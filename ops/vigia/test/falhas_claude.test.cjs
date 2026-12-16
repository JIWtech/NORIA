'use strict';
// Classificação das falhas do Claude e leitura da hora em que o limite do plano libera.

const test = require('node:test');
const assert = require('node:assert/strict');

const { classificarFalha, lerVoltaDoLimite, custoAContar } = require('../lib/falhas_claude.cjs');
const { investigar } = require('../lib/investigador.cjs');

const AGORA = new Date('2026-12-16T19:36:00.000Z');

test('reconhece cada falha do Claude pelo texto que ele devolve', () => {
  const casos = {
    limite_plano: [
      "You've hit your 5-hour limit · resets 10pm (UTC)",
      "You've hit your weekly limit · resets Dec 18, 10pm (UTC)",
      "You've hit your session limit",
      "You've hit your monthly spend limit",
      'Claude AI usage limit reached|1797458400',
      'Error: rate limit exceeded, try again later.',
    ],
    sem_acesso: [
      'Not logged in · Please run /login',
      'OAuth token has expired. Please obtain a new token',
      'OAuth token revoked · Please run /login',
      'Invalid API key · Fix external API key',
      'API Error: 401 {"type":"error","error":{"type":"authentication_error"}}',
      'Credit balance is too low',
      "You're out of usage credits. Run /usage-credits",
    ],
    instavel: [
      'API Error: 529 {"type":"error","error":{"type":"overloaded_error"}}',
      'API Error: 500 Internal server error',
      'API Error: Connection error.',
      'getaddrinfo EAI_AGAIN api.anthropic.com',
      'read ECONNRESET',
    ],
    configuracao: [
      'spawn claude ENOENT',
      "error: unknown option '--json-schema'",
      '--json-schema is not a valid JSON Schema: no schema with key or ref',
    ],
    orcamento: ['Reached maximum budget ($5)'],
    sessao_perdida: ['No conversation found with session ID: 1a2b'],
    falha: ['Falha na execução.', ''],
  };
  for (const [esperado, textos] of Object.entries(casos)) {
    for (const texto of textos) assert.equal(classificarFalha(texto), esperado, texto);
  }
  assert.equal(classificarFalha('', 'error_max_budget_usd'), 'orcamento');
  assert.equal(classificarFalha('', 'error_max_structured_output_retries'), 'json_invalido');
});

test('lê quando o limite libera, em qualquer formato que o Claude usa', () => {
  const ler = (texto) => lerVoltaDoLimite(texto, AGORA)?.toISOString() ?? null;
  assert.equal(ler("You've hit your 5-hour limit · resets 10pm (UTC)"), '2026-12-16T22:00:00.000Z');
  // Hora que já passou hoje é a de amanhã.
  assert.equal(ler("You've hit your 5-hour limit · resets 3:30am (UTC)"), '2026-12-17T03:30:00.000Z');
  assert.equal(ler('resets 7pm (America/Sao_Paulo)'), '2026-12-16T22:00:00.000Z');
  assert.equal(ler("You've hit your weekly limit · resets Dec 18, 10pm (UTC)"), '2026-12-18T22:00:00.000Z');
  // Virada de ano: janeiro visto em dezembro é do ano seguinte.
  assert.equal(
    lerVoltaDoLimite('resets Jan 2, 12am (UTC)', new Date('2026-12-29T12:00:00.000Z')).toISOString(),
    '2027-01-02T00:00:00.000Z',
  );
  assert.equal(ler(`Claude AI usage limit reached|${Date.parse('2026-12-16T22:00:00.000Z') / 1000}`), '2026-12-16T22:00:00.000Z');
  assert.equal(ler("You've hit your session limit"), null);
  assert.equal(ler('resets 10pm (Fuso/Inventado)'), null);
});

test('limite lido no minuto em que ele libera não vira uma espera de 24 h', () => {
  const ler = (instante) => lerVoltaDoLimite("You've hit your 5-hour limit · resets 10pm (UTC)", new Date(instante));
  // Hora recém-passada: ele já liberou ou está liberando, então a próxima rodada tenta.
  assert.equal(ler('2026-12-16T22:00:30.000Z'), null);
  assert.equal(ler('2026-12-16T23:30:00.000Z').toISOString(), '2026-12-17T22:00:00.000Z');
});

test('disco cheio ou pasta sem permissão é problema da instalação, não do caso', () => {
  assert.equal(classificarFalha('ENOSPC: no space left on device, write'), 'configuracao');
  assert.equal(classificarFalha("EACCES: permission denied, mkdir '/dados/vigia'"), 'configuracao');
});

test('custo a contar: o real quando existe, o reservado quando o processo foi morto', () => {
  assert.equal(custoAContar({ ok: true, custoUsd: 0.4 }, 10), 0.4);
  assert.equal(custoAContar({ ok: false, motivo: 'json_invalido', custoUsd: 2 }, 10), 2);
  assert.equal(custoAContar({ ok: false, motivo: 'tempo' }, 10), 10);
  assert.equal(custoAContar({ ok: false, motivo: 'cancelado' }, 10), 10);
  assert.equal(custoAContar({ ok: false, motivo: 'limite_plano' }, 10), 0);
  assert.equal(custoAContar(null, 10), 0);
});

function chamadaBase() {
  return { comando: 'claude', args: [], env: { CLAUDE_CODE_OAUTH_TOKEN: 'segredo-oauth' }, cwd: '.' };
}

test('o limite visto em produção vira limite_plano com a hora da volta, não uma falha comum', async () => {
  const resultado = await investigar({
    chamada: chamadaBase(),
    agora: () => AGORA,
    executar: async () => ({
      codigo: 1,
      stdout: JSON.stringify({ is_error: true, result: "You've hit your 5-hour limit · resets 10pm (UTC)", total_cost_usd: 0 }),
      stderr: '',
    }),
  });
  assert.equal(resultado.motivo, 'limite_plano');
  assert.equal(resultado.voltaEm, '2026-12-16T22:00:00.000Z');
});

test('falha paga informa o custo, para o teto do dia valer', async () => {
  const resultado = await investigar({
    chamada: chamadaBase(),
    executar: async () => ({
      codigo: 1,
      stdout: JSON.stringify({ is_error: true, subtype: 'error_max_budget_usd', total_cost_usd: 5.2 }),
      stderr: '',
    }),
  });
  assert.equal(resultado.motivo, 'orcamento');
  assert.equal(resultado.custoUsd, 5.2);
});

test('relatório de correção sem branch nem resumo é aproveitado como caso para a equipe', async () => {
  const relatorio = {
    tenant: 'arte_bronze', sintoma: 'A IA repetiu a pergunta.', causa: 'Outra correção no ar mexe no mesmo lugar.',
    detalhe_tecnico: 'salon_engine.js', contexto: '2 vezes hoje.', tipo: 'correcao', pergunta: null,
    correcao_resumo: '', arquivos: [], testes: '', gemini_real: 'nao_rodado', workflows: [], branch: null,
    precisa_humano: false,
  };
  const resultado = await investigar({
    chamada: chamadaBase(),
    executar: async () => ({ codigo: 0, stdout: JSON.stringify({ structured_output: relatorio, total_cost_usd: 1.2 }), stderr: '' }),
  });
  assert.equal(resultado.ok, true);
  assert.equal(resultado.relatorio.precisa_humano, true);
  assert.equal(resultado.relatorio.branch, null);
  assert.equal(resultado.relatorio.correcao_resumo, null);
  assert.equal(resultado.relatorio.causa, relatorio.causa);
});
