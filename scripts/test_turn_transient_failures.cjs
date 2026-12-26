// Falhas transitórias antes do envio voltam para a fila (retry com o backoff do tenant) em vez de virar review:
// - resposta manual do atendente com origem ainda não atestada (TURN_CONTROL_ORIGIN_REQUIRED, HTTP 400 da RPC);
// - pressão do provedor Gemini (429) na geração.
// Funções REAIS do CORE gerado, executadas pelo executor de homologação.
// Rodar: node --test scripts/test_turn_transient_failures.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ex = require('./homolog/genesis_executor.cjs');
const { HttpFailure } = require('./lib/n8n_http.cjs');

const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, 'homolog/fixtures/genesis_scenarios.json'), 'utf8'));
const raised = message => { const error = new Error('Request failed with status code 400'); error.response = { data: { message } }; return error; };
const reply = { reply: 'Temos sim, qual modelo você procura?', response_contract: { handoff_announced: false }, semantic_intent: { primary_intent: 'inventory_search', topics: ['catalog'] } };

async function run({ rpcOverrides = null, geminiOverride = null } = {}) {
  const scenario = { name: 'transient', turns: [{ text: 'Vocês têm carro automático?', gemini: reply }], auditor_responses: [] };
  const result = await ex.runScenario(scenario, { mode: 'fixtures', geminiKey: null, settings: ex.loadSettings(), inventory: fixtures.inventory,
    seed: w => { if (rpcOverrides) w.rpcOverrides = { ...(w.rpcOverrides || {}), ...rpcOverrides }; }, geminiOverride });
  return result.world;
}

test('origem da resposta manual ainda não atestada: o turno espera (retry), sem envio e com o código do banco', async () => {
  const world = await run({ rpcOverrides: { magia_turn_suppression_status: () => { throw raised('TURN_CONTROL_ORIGIN_REQUIRED'); } } });
  assert.deepEqual(world.log.failures.map(f => [f.error, f.retryable]), [['TURN_CONTROL_ORIGIN_REQUIRED', true]]);
  assert.equal(world.log.simulated_sends.length, 0);
});

// No n8n o erro do helper chega sem corpo. De 15 a 21/12/2026, 7 conversas da Arte Bronze travaram em revisão por isso: o
// motor pedia a resposta sem os detalhes e nunca via o TURN_CONTROL_ORIGIN_REQUIRED que mandaria esperar.
test('erro do banco como o n8n entrega: o motor lê o motivo e o turno espera', async () => {
  const world = await run({ rpcOverrides: { magia_turn_suppression_status: () => new HttpFailure(400, { code: 'P0001', message: 'TURN_CONTROL_ORIGIN_REQUIRED' }) } });
  assert.deepEqual(world.log.failures.map(f => [f.error, f.retryable]), [['TURN_CONTROL_ORIGIN_REQUIRED', true]]);
  assert.equal(world.log.simulated_sends.length, 0);
});

test('outro erro do banco como o n8n entrega continua em revisão, com o motivo registrado', async () => {
  const world = await run({ rpcOverrides: { magia_turn_suppression_status: () => new HttpFailure(400, { code: 'P0001', message: 'SOME_CONTRACT_BROKEN' }) } });
  assert.deepEqual(world.log.failures.map(f => [f.error, f.retryable]), [['SUPABASE_RAISED:SOME_CONTRACT_BROKEN', false]]);
});

test('outro erro levantado pelo banco continua permanente, mas registrado pelo token e não pela mensagem HTTP', async () => {
  const world = await run({ rpcOverrides: { magia_turn_suppression_status: () => { throw raised('SOME_CONTRACT_BROKEN'); } } });
  assert.deepEqual(world.log.failures.map(f => [f.error, f.retryable]), [['SUPABASE_RAISED:SOME_CONTRACT_BROKEN', false]]);
});

test('PostgREST em body/error serializado mantém o token e aguarda a origem antes do envio', async () => {
  for (const shape of [
    { response: { body: JSON.stringify({ message: 'TURN_CONTROL_ORIGIN_REQUIRED' }) } },
    { error: JSON.stringify({ message: 'TURN_CONTROL_ORIGIN_REQUIRED' }) },
    { cause: { response: { data: JSON.stringify({ message: 'TURN_CONTROL_ORIGIN_REQUIRED' }) } } },
  ]) {
    const world = await run({ rpcOverrides: { magia_turn_suppression_status: () => {
      throw Object.assign(new Error('Request failed with status code 400'), shape);
    } } });
    assert.deepEqual(world.log.failures.map(f => [f.error, f.retryable]), [['TURN_CONTROL_ORIGIN_REQUIRED', true]]);
    assert.equal(world.log.simulated_sends.length, 0);
  }
});

test('corpo arbitrário do provedor não é convertido em token de autorização', async () => {
  const world = await run({ rpcOverrides: { magia_turn_suppression_status: () => {
    throw Object.assign(new Error('Request failed with status code 400'), { response: { body: '{"message":"conteúdo privado do cliente"}' } });
  } } });
  assert.equal(world.log.simulated_sends.length, 0);
  assert.equal(world.log.failures[0].retryable, false);
  assert.doesNotMatch(world.log.failures[0].error, /privado|cliente/);
});

// 19 e 21/12/2026: o banco não respondeu à reserva de cota em 3 s e a conversa ficou travada em revisão.
test('banco sem resposta na reserva de cota: retry pela fila, sem envio', async () => {
  const world = await run({ rpcOverrides: { magia_gemini_reserve: () => { throw new Error('timeout of 3000ms exceeded'); } } });
  assert.deepEqual(world.log.failures.map(f => [f.error, f.retryable]), [['GEMINI_RATE_CONTROL_UNAVAILABLE', true]]);
  assert.equal(world.log.simulated_sends.length, 0);
});

test('reserva de cota sem configuração ou sem cliente identificado continua em revisão', () => {
  for (const file of ['n8n/sources/noria_core.js', 'n8n/sources/salon/salon_engine.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const start = source.indexOf('function turnFailureIsTransient');
    const isTransient = new Function(source.slice(start, source.indexOf('\n}', start) + 2) + '; return turnFailureIsTransient;')();
    const verdict = reason => isTransient({ category: 'rate_control_unavailable', reason });
    for (const reason of ['distributed_controller_unavailable', 'tenant_budget_unavailable']) assert.equal(verdict(reason), true, file + ' ' + reason);
    for (const reason of ['distributed_controller_not_configured', 'tenant_budget_context_missing', 'denied']) assert.equal(verdict(reason), false, file + ' ' + reason);
  }
});

test('Gemini 429 na geração: retry pela fila, nenhuma mensagem pronta enviada ao cliente', async () => {
  const geminiOverride = (body, schema) => {
    if (!schema.properties?.semantic_intent) return undefined;
    const error = new Error('Request failed with status code 429'); error.statusCode = 429; error.response = { status: 429, headers: { 'retry-after': '120' } };
    throw error;
  };
  const world = await run({ geminiOverride });
  assert.equal(world.log.failures.length, 1, JSON.stringify(world.log.failures));
  assert.equal(world.log.failures[0].retryable, true, JSON.stringify(world.log.failures));
  assert.match(world.log.failures[0].error, /^GEMINI_/);
  assert.equal(world.log.simulated_sends.length, 0);
});
