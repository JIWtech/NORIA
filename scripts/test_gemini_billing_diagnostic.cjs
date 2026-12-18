// Gemini 402 ("créditos pré-pagos esgotados", produção 18/12/2026): a falha tem nome próprio em vez de HTTP_REQUEST_FAILED.
// Rodar: node --test scripts/test_gemini_billing_diagnostic.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const shared = file => fs.readFileSync(path.join(__dirname, '../n8n/sources/shared', file), 'utf8').replace(/\r\n/g, '\n');
const diagnose = new Function(shared('http_diagnostics.js') + '; return httpSafeDiagnostic;')();

const erro402 = (mensagem) => Object.assign(new Error('Request failed with status code 402'), {
  response: {
    status: 402,
    data: { error: { code: 402, message: mensagem } },
  },
});

test('402 com créditos esgotados vira billing e não repete a chamada', () => {
  const d = diagnose(erro402('Your prepayment credits are depleted. Please go to AI Studio to manage your project and billing.'),
    { model: 'gemini-3.6-flash', operation: 'redacao' });
  assert.equal(d.category, 'billing');
  assert.equal(d.retryable, false);
  assert.equal(d.http_status, 402);
});

test('402 sem corpo também é billing', () => {
  const d = diagnose(Object.assign(new Error('Request failed with status code 402'), { response: { status: 402 } }), {});
  assert.equal(d.category, 'billing');
});

test('mensagem de crédito esgotado sem status também é billing', () => {
  const d = diagnose(new Error('prepayment credits are depleted'), {});
  assert.equal(d.category, 'billing');
});

test('as categorias que já existiam continuam as mesmas', () => {
  const com = (status) => diagnose(Object.assign(new Error('x'), { response: { status } }), {}).category;
  assert.equal(com(429), 'rate_limit');
  assert.equal(com(401), 'authentication');
  assert.equal(com(403), 'permission');
  assert.equal(com(404), 'model_unavailable');
  assert.equal(com(400), 'invalid_request_or_schema');
  assert.equal(com(503), 'upstream_server');
});

test('o cliente HTTP nomeia a falha como GEMINI_CREDITS_DEPLETED', () => {
  assert.match(shared('http_client.js'), /category === 'billing' \? 'GEMINI_CREDITS_DEPLETED'/);
});
