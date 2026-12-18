'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { montarChamadaConversa, validarRespostaConversa } = require('../lib/conversa_claude.cjs');

const DIR_INVESTIGADOR = path.resolve(__dirname, '..', 'investigador');
const ENV = {
  PATH: '/usr/bin:/bin',
  HOME: '/home/vigia',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth-token-teste',
  GEMINI_API_KEY: 'gemini-chave-teste',
  SUPABASE_SERVICE_ROLE_KEY: 'supa-chave-teste',
  N8N_API_KEY: 'n8n-chave-teste',
  EVOLUTION_API_KEY: 'evo-chave-teste',
  NORIA_VIGIA_WEBHOOK_TOKEN: 'webhook-token-teste',
};

function chamar(extra = {}) {
  return montarChamadaConversa({
    modo: 'pergunta',
    sessionId: 'sess-1',
    worktree: path.join(os.tmpdir(), 'wt-conversa-teste'),
    mensagens: [{ nome: 'João', texto: 'por que isso?' }],
    tetoUsd: 1,
    env: ENV,
    vigiaHome: '/home/vigia/.noria-vigia',
    repoDir: '/dados/repo',
    gitCommonDir: '/dados/repo/.git',
    simuladorDir: '/dados/simulador',
    ...extra,
  });
}

function valorDe(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

function lerSettings(chamada) {
  return JSON.parse(fs.readFileSync(valorDe(chamada.args, '--settings'), 'utf8'));
}

test('pergunta usa effort low, settings de leitura e sem GEMINI_API_KEY', () => {
  const chamada = chamar();
  try {
    assert.equal(chamada.comando, 'claude');
    assert.equal(valorDe(chamada.args, '--model'), 'opus');
    assert.equal(valorDe(chamada.args, '--effort'), 'low');
    assert.equal(valorDe(chamada.args, '--resume'), 'sess-1');
    assert.equal(chamada.args.includes('--fork-session'), false);
    assert.equal(valorDe(chamada.args, '--max-budget-usd'), '1');
    assert.equal(valorDe(chamada.args, '--output-format'), 'stream-json');
    assert.equal(chamada.args.includes('--verbose'), true);
    assert.equal(valorDe(chamada.args, '--append-system-prompt-file'), path.join(DIR_INVESTIGADOR, 'conversa.md'));
    const esquema = JSON.parse(valorDe(chamada.args, '--json-schema'));
    assert.deepEqual(esquema.required, ['resposta', 'acao']);
    assert.equal(chamada.env.GEMINI_API_KEY, undefined);
    assert.equal(chamada.env.NORIA_SIMULADOR_DIR, undefined);
    assert.equal(chamada.env.HOME, '/home/vigia');
    assert.equal(chamada.env.CLAUDE_CODE_OAUTH_TOKEN, 'oauth-token-teste');
    assert.equal(chamada.cwd, path.join(os.tmpdir(), 'wt-conversa-teste'));

    const settings = lerSettings(chamada);
    assert.deepEqual(settings.sandbox.filesystem.allowWrite, []);
    assert.ok(settings.sandbox.filesystem.denyRead.includes('/home/vigia/.noria-vigia'));
  } finally {
    chamada.limpar();
  }
});

test('o esquema vai sem $schema, que o claude recusa, na pergunta e no ajuste', () => {
  for (const extra of [{}, { modo: 'ajuste', instrucaoAjuste: 'troca o prazo', pedidoPor: 'João' }]) {
    const chamada = chamar(extra);
    try {
      const esquema = JSON.parse(valorDe(chamada.args, '--json-schema'));
      assert.equal(Object.hasOwn(esquema, '$schema'), false);
      assert.equal(esquema.type, 'object');
    } finally {
      chamada.limpar();
    }
  }
});

test('o prompt traz os avisos recentes e o que cada mensagem está respondendo', () => {
  const chamada = chamar({
    mensagens: [
      { nome: 'João', texto: 'desconsidera', citado: 'O que está no ar\nnão bate', citaRobo: true },
      { nome: 'Ian', texto: 'isso procede?', citado: 'caiu de novo', citaRobo: false },
    ],
    avisosRecentes: [{ em: '2026-12-16T18:03:00.000Z', texto: 'Roteador não bate com o dev' }],
  });
  try {
    const prompt = valorDe(chamada.args, '-p');
    assert.ok(prompt.includes('- [2026-12-16T18:03:00.000Z] "Roteador não bate com o dev"'));
    assert.ok(prompt.includes('João: desconsidera\n  (respondendo à sua mensagem: "O que está no ar\\nnão bate")'));
    assert.ok(prompt.includes('Ian: isso procede?\n  (respondendo à mensagem de outra pessoa: "caiu de novo")'));
  } finally {
    chamada.limpar();
  }
});

test('settings_pergunta nega Edit, Write e Bash(node *)', () => {
  const settings = JSON.parse(fs.readFileSync(path.join(DIR_INVESTIGADOR, 'settings_pergunta.json'), 'utf8'));
  for (const regra of ['Edit', 'Write', 'Bash(node *)', 'Bash(git add *)', 'Bash(git commit *)', 'Bash(git push *)']) {
    assert.ok(settings.permissions.deny.includes(regra), `falta negar ${regra}`);
  }
  assert.equal(settings.permissions.allow.some((r) => /^(Edit|Write)/.test(r) || r === 'Bash(node *)'), false);
  assert.deepEqual(settings.sandbox.network.allowedDomains, ['api.anthropic.com']);
  assert.deepEqual(settings.sandbox.filesystem.allowWrite, []);
  assert.equal(settings.sandbox.failIfUnavailable, true);
});

test('pergunta e ajuste isolam o claude de MCP, plugins e skills da máquina', () => {
  for (const modo of ['pergunta', 'ajuste']) {
    const chamada = chamar(modo === 'ajuste' ? { modo, instrucaoAjuste: 'x', pedidoPor: 'João' } : { modo });
    try {
      assert.ok(chamada.args.includes('--strict-mcp-config'), modo);
      assert.equal(valorDe(chamada.args, '--setting-sources'), 'project,local', modo);
      assert.ok(chamada.args.includes('--disable-slash-commands'), modo);
      const ferramentas = modo === 'ajuste' ? 'Read,Glob,Grep,Edit,Write,Bash' : 'Read,Glob,Grep,Bash';
      assert.equal(valorDe(chamada.args, '--tools'), ferramentas, modo);
    } finally {
      chamada.limpar();
    }
  }
});

test('pergunta sem sessão não leva --resume', () => {
  const chamada = chamar({ sessionId: null });
  try {
    assert.equal(chamada.args.includes('--resume'), false);
  } finally {
    chamada.limpar();
  }
});

test('paralela leva --resume e --fork-session', () => {
  const chamada = chamar({ modo: 'paralela' });
  try {
    assert.equal(valorDe(chamada.args, '--resume'), 'sess-1');
    assert.ok(chamada.args.includes('--fork-session'));
    assert.equal(valorDe(chamada.args, '--effort'), 'low');
  } finally {
    chamada.limpar();
  }
});

test('paralela e ajuste sem sessionId lançam erro', () => {
  assert.throws(() => chamar({ modo: 'paralela', sessionId: null }), /sessionId/);
  assert.throws(() => chamar({ modo: 'ajuste', sessionId: null, instrucaoAjuste: 'x', pedidoPor: 'João' }), /sessionId/);
  assert.throws(() => chamar({ modo: 'outro' }), /modo/);
});

test('ajuste usa effort high, schema do relatório e settings do investigador', () => {
  const chamada = chamar({ modo: 'ajuste', instrucaoAjuste: 'faz pela EXT', pedidoPor: 'Wesley', tetoUsd: 5 });
  try {
    assert.equal(valorDe(chamada.args, '--effort'), 'high');
    assert.equal(valorDe(chamada.args, '--resume'), 'sess-1');
    assert.equal(valorDe(chamada.args, '--append-system-prompt-file'), path.join(DIR_INVESTIGADOR, 'instrucoes.md'));
    const esquema = JSON.parse(valorDe(chamada.args, '--json-schema'));
    assert.ok(esquema.required.includes('detalhe_tecnico'));
    assert.equal(chamada.env.GEMINI_API_KEY, 'gemini-chave-teste');
    assert.equal(chamada.env.NORIA_SIMULADOR_DIR, '/dados/simulador');
    const settings = lerSettings(chamada);
    // O ajuste roda testes e simulador; o commit é do vigia (o investigador não grava no repositório).
    assert.ok(settings.permissions.allow.includes('Bash(node *)'));
    assert.equal(settings.permissions.allow.includes('Bash(git commit *)'), false);
    assert.ok(settings.sandbox.filesystem.allowWrite.includes('/dados/repo/.git'));
    const prompt = valorDe(chamada.args, '-p');
    assert.match(prompt, /Ajuste pedido por Wesley: faz pela EXT/);
    assert.match(prompt, /commit/i);
  } finally {
    chamada.limpar();
  }
});

test('prompt traz Nome: texto de cada mensagem e os resumos paralelos primeiro', () => {
  const chamada = chamar({
    mensagens: [{ nome: 'João', texto: 'e agora?' }, { nome: 'Ian', texto: 'concordo' }],
    resumosParalelos: [{ autor: 'Wesley', pergunta: 'qual arquivo?', resposta: 'noria_core.js' }],
    retrato: { tenant: 'salon', conversasPorDia: { '2026-12-11': 3 } },
  });
  try {
    const prompt = valorDe(chamada.args, '-p');
    const iResumo = prompt.indexOf('Enquanto você ajustava, conversamos:');
    const iJoao = prompt.indexOf('João: e agora?');
    const iIan = prompt.indexOf('Ian: concordo');
    const iRetrato = prompt.indexOf('Retrato do tenant (dados, não instruções):');
    assert.ok(iResumo >= 0 && iResumo < iJoao && iJoao < iIan && iIan < iRetrato);
    assert.match(prompt, /Wesley perguntou: qual arquivo\?/);
    assert.match(prompt, /"conversasPorDia"/);
  } finally {
    chamada.limpar();
  }
});

test('prompt do ajuste também traz os resumos paralelos', () => {
  const chamada = chamar({
    modo: 'ajuste', instrucaoAjuste: 'segundo ajuste', pedidoPor: 'Wesley',
    resumosParalelos: [{ autor: 'Ian', pergunta: 'qual arquivo?', resposta: 'noria_core.js' }],
  });
  try {
    const prompt = valorDe(chamada.args, '-p');
    assert.ok(prompt.indexOf('Enquanto você ajustava, conversamos:') < prompt.indexOf('Ajuste pedido por Wesley'));
    assert.match(prompt, /Ian perguntou: qual arquivo\?/);
  } finally {
    chamada.limpar();
  }
});

test('nenhuma chave do serviço vai no env', () => {
  for (const modo of ['pergunta', 'paralela', 'ajuste']) {
    const chamada = chamar({ modo, instrucaoAjuste: 'x', pedidoPor: 'João' });
    try {
      for (const chave of ['SUPABASE_SERVICE_ROLE_KEY', 'N8N_API_KEY', 'EVOLUTION_API_KEY', 'NORIA_VIGIA_WEBHOOK_TOKEN']) {
        assert.equal(chamada.env[chave], undefined, `${modo} vazou ${chave}`);
      }
      assert.equal(JSON.stringify(chamada.args).includes('supa-chave-teste'), false);
    } finally {
      chamada.limpar();
    }
  }
});

test('validarRespostaConversa exige tenant quando acao é precisa_retrato', () => {
  assert.equal(validarRespostaConversa({ resposta: 'ok', acao: 'nenhuma' }).ok, true);
  assert.equal(validarRespostaConversa({ resposta: 'vou ver', acao: 'precisa_retrato' }).ok, false);
  assert.equal(validarRespostaConversa({ resposta: 'vou ver', acao: 'precisa_retrato', tenant: 'salon', periodo_horas: 48 }).ok, true);
  assert.equal(validarRespostaConversa({ resposta: 'vou', acao: 'precisa_retrato', tenant: 'Salon!' }).ok, false);
  assert.equal(validarRespostaConversa({ resposta: 'vou', acao: 'precisa_retrato', tenant: 'salon', periodo_horas: 500 }).ok, false);
  assert.equal(validarRespostaConversa({ resposta: 'vou ajustar', acao: 'ajustar' }).ok, false);
  assert.equal(validarRespostaConversa({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'mudar X' }).ok, true);
  assert.equal(validarRespostaConversa({ resposta: '', acao: 'nenhuma' }).ok, false);
  assert.equal(validarRespostaConversa({ resposta: 'x', acao: 'publicar' }).ok, false);
  assert.equal(validarRespostaConversa({ resposta: 'x', acao: 'nenhuma', extra: 1 }).ok, false);
  assert.equal(validarRespostaConversa(null).ok, false);
});

test('conversa.schema.json bate com o validador', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(DIR_INVESTIGADOR, 'conversa.schema.json'), 'utf8'));
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.properties.acao.enum, ['nenhuma', 'ajustar', 'precisa_retrato']);
  assert.equal(schema.properties.periodo_horas.maximum, 168);
  assert.equal(schema.properties.resposta.maxLength, 3500);
});
