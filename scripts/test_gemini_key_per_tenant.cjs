// Chave do Gemini por cliente: GEMINI_API_KEY_<CLIENTE> no ambiente do n8n (ex.: GEMINI_API_KEY_ARTE_BRONZE), senão a
// GEMINI_API_KEY geral. A regra foi ao ar em 18/12/2026 sem passar pelo git, e a publicação de 21/12, feita das fontes, a
// apagou dos salões. Este teste prende a regra nas fontes. Follow-up, mensagens de agendamento e roteador têm o caso nos
// próprios testes (test_follow_up_closure, test_appointment_messages_dispatch, test_kanban_flow_commands).
// Rodar: node --test scripts/test_gemini_key_per_tenant.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

// Módulo http_client com o mínimo do motor em volta.
function httpClient({ tenantSlug, variables }) {
  const requests = [];
  const deps = {
    tenantSlug, env: (name, fallback = '') => variables[name] || fallback,
    helpers: { httpRequest: async options => { requests.push(options); return { ok: true }; } },
    checkGeminiCircuitBreaker: () => null, estimateGeminiTokens: () => 1, acquireGeminiConcurrencySlot: async () => ({}),
    releaseGeminiConcurrencySlot: async () => {}, recordGeminiSuccess() {}, recordGeminiUsage() {},
    recordGeminiCircuitFailure() {}, httpSafeDiagnostic: error => ({ category: 'other', message: String(error) }), supabaseRaisedToken: () => '',
  };
  const source = read('n8n/sources/shared/http_exchange.js') + '\n' + read('n8n/sources/shared/tenant_credentials.js') + '\n' + read('n8n/sources/shared/http_client.js');
  const api = new Function(...Object.keys(deps), source + '\nreturn { httpJson };')(...Object.values(deps));
  return { ...api, requests };
}
const keySent = async options => {
  const client = httpClient(options);
  await client.httpJson('POST', GEMINI_URL, { 'Content-Type': 'application/json' }, { contents: [] });
  assert.equal(client.requests[0].headers['Content-Type'], 'application/json');
  return client.requests[0].headers['x-goog-api-key'];
};

test('motores: a chamada ao Gemini usa a chave do cliente do turno', async () => {
  const variables = { GEMINI_API_KEY: 'geral', GEMINI_API_KEY_ARTE_BRONZE: 'da-arte', GEMINI_API_KEY_CLINICA_NUBIA_OFICIAL: 'da-nubia' };
  assert.equal(await keySent({ tenantSlug: 'arte_bronze', variables }), 'da-arte');
  assert.equal(await keySent({ tenantSlug: 'clinica-nubia-oficial', variables }), 'da-nubia');
});

test('motores: cliente sem chave própria usa a geral, nunca a de outro cliente', async () => {
  const variables = { GEMINI_API_KEY: 'geral', GEMINI_API_KEY_ARTE_BRONZE: 'da-arte', GEMINI_API_KEY_: 'sem-nome' };
  assert.equal(await keySent({ tenantSlug: 'rharo', variables }), 'geral');
  assert.equal(await keySent({ tenantSlug: '', variables }), 'geral');
});

test('motores: a chave do Gemini não vai para outros serviços', async () => {
  const client = httpClient({ tenantSlug: 'arte_bronze', variables: { GEMINI_API_KEY: 'geral', GEMINI_API_KEY_ARTE_BRONZE: 'da-arte' } });
  await client.httpJson('GET', 'https://db.test/rest/v1/tenants', { apikey: 'banco' });
  assert.deepEqual(client.requests[0].headers, { apikey: 'banco' });
});

test('motores: o portão de uso aceita o cliente que só tem a chave própria', () => {
  const gate = key => new Function('settingsFor', 'env', 'geminiTenantUsageSnapshot', 'tenantSlug', 'geminiKeyFor',
    read('n8n/sources/shared/gemini_usage.js') + '\nreturn usageGate({});')(() => ({}), name => ({ GEMINI_ENABLED: 'true' })[name] || '', null, 'arte_bronze', () => key);
  assert.equal(gate('da-arte').allowed, true);
  assert.equal(gate('').allowed, false);
});

test('motores: só o httpJson põe a chave do Gemini na requisição', () => {
  for (const file of ['n8n/sources/noria_core.js', 'n8n/sources/salon/salon_engine.js']) {
    const code = read(file);
    assert.equal(code.split("'x-goog-api-key'").length - 1, 1, file);
    assert.equal(code.split("env('GEMINI_API_KEY')").length - 1, 1, file);
  }
});

test('roteador e disparos: toda leitura da chave geral é a reserva da chave do cliente', () => {
  const files = ['command_router', 'broadcast_campaign_worker', 'whatsapp_follow_up_dispatch', 'whatsapp_appointment_messages_dispatch'];
  for (const file of files) {
    const lines = read('n8n/code/' + file + '.js').split('\n').filter(line => line.includes("env('GEMINI_API_KEY')"));
    assert.ok(lines.length > 0, file);
    for (const line of lines) {
      // O disparo mistura clientes numa rodada e só começa com a chave geral configurada.
      if (file === 'broadcast_campaign_worker' && /^  const apiKey = /.test(line)) continue;
      assert.match(line, /GEMINI_API_KEY_' \+/, file + ': ' + line.trim());
    }
  }
});

test('disparos: cada análise de descadastro usa a chave do próprio cliente', async () => {
  const review = slug => ({ event_id: 'ev-' + slug, tenant_id: 'id-' + slug, tenant_slug: slug, channel_type: 'whatsapp',
    external_conversation_id: '5511999990000@s.whatsapp.net', campaign_id: 'c1', broadcast_message: 'Promoção', message_text: 'Quero sair' });
  const keys = [];
  const httpRequest = async options => {
    const url = String(options.url);
    if (url.endsWith('/rpc/broadcast_claim_opt_out_reviews')) return [review('arte_bronze'), review('rharo')];
    if (url.endsWith('/rpc/broadcast_claim_due_campaigns')) return [];
    if (url.endsWith('/rpc/magia_gemini_reserve')) return { allowed: true };
    if (url.includes('/tenant_settings')) return [{ settings: { ai_model: 'gemini-2.5-flash' } }];
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      keys.push(options.headers['x-goog-api-key']);
      return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"requested":false,"evidence_ids":[]}' }] } }] };
    }
    return null;
  };
  await new AsyncFunction('$json', '$env', read('n8n/code/broadcast_campaign_worker.js')).call({ helpers: { httpRequest } }, {},
    { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', GEMINI_API_KEY: 'geral', GEMINI_API_KEY_ARTE_BRONZE: 'da-arte',
      BROADCAST_WORKER_BUDGET_SECONDS: '1' });
  assert.deepEqual(keys, ['da-arte', 'geral']);
});
