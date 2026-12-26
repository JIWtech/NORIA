// IA-18/IA-25: o worker de disparos versionado em n8n/code é o fluxo por lease do servidor, identifica o canal por
// aliases de instância e agenda o próximo envio com o intervalo de proteção do número.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { asN8n, HttpFailure } = require('./lib/n8n_http.cjs');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const code = fs.readFileSync('n8n/code/broadcast_campaign_worker.js', 'utf8');
const run = new AsyncFunction('$json', '$env', code);

const CHANNELS = [{ external_id: 'nubia-oficial', config: {} }];
// Relógio fixo para o worker (que usa new Date()); padrão: 15:00 em Brasília, fora do horário de silêncio.
function withClock(iso, fn) {
  const Real = Date, fixed = new Real(iso).getTime();
  class Fixed extends Real { constructor(...a) { super(...(a.length ? a : [fixed])); } static now() { return fixed; } }
  globalThis.Date = Fixed;
  return fn().finally(() => { globalThis.Date = Real; });
}

async function execute({ channels = CHANNELS, instance = 'nubia-oficial', protection = { min_interval_seconds: 2460, max_interval_seconds: 3300, max_consecutive_failures: 5 },
  now = '2026-11-12T18:00:00Z', settings = {}, timezone = 'America/Sao_Paulo', settingsFail = false, deferRows = 1,
  delivery = { statusCode: 201, body: { key: { id: 'MSG1' } } }, reviews = [], gemini = null } = {}) {
  const calls = [];
  const campaign = { id: 'c1', tenant_id: 't1', tenant_slug: 'nubia', channel_type: 'whatsapp', name: 'Teste', message_text: 'Oi {nome}!' };
  const recipient = { id: 'r1', tenant_id: 't1', external_conversation_id: '5511999990000@s.whatsapp.net', contact_name: 'Ana', idempotency_key: 'k1' };
  const httpRequest = async (options) => {
    calls.push(options);
    const url = options.url;
    if (url.includes('/rest/v1/rpc/')) {
      const name = url.split('/rpc/')[1];
      const table = {
        broadcast_claim_opt_out_reviews: reviews,
        magia_gemini_reserve: { allowed: true, lease_id: 'g1' },
        broadcast_claim_due_campaigns: [campaign],
        broadcast_recover_stale_leases: null,
        broadcast_protection_settings: protection,
        broadcast_daily_quota: { ok: true, remaining: 10 },
        broadcast_claim_batch: [recipient],
        broadcast_begin_send_paced: 'sending',
        broadcast_record_result: null,
        broadcast_schedule_next: { ok: true, next_send_at: '2026-11-12T13:00:00Z', db_now: '2026-11-12T12:00:00Z' },
        broadcast_release_campaign: { status: 'sending' },
      };
      return table[name];
    }
    if (url.includes('/rest/v1/tenant_settings')) {
      if (settingsFail) throw new Error('settings unavailable');
      return [{ settings, timezone }];
    }
    if (url.includes('/rest/v1/broadcast_campaigns') && options.method === 'PATCH') return Array.from({ length: deferRows }, () => ({ id: 'c1' }));
    if (url.includes('/rest/v1/channels')) return channels;
    if (url.includes('evo.test')) return delivery;
    if (url.includes('generativelanguage')) return gemini;
    return null;
  };
  const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', EVOLUTION_API_URL_NUBIA: 'https://evo.test', EVOLUTION_API_KEY_NUBIA: 'x',
    EVOLUTION_INSTANCE_NUBIA: instance, BROADCAST_WORKER_BUDGET_SECONDS: '1', GEMINI_API_KEY: 'fake',
    GEMINI_RATE_SCOPE: 'noria', GEMINI_MAX_RPM: '10', GEMINI_MAX_TPM: '100000', GEMINI_MAX_RPD: '1000' };
  const out = (await withClock(now, () => run.call({ helpers: { httpRequest: asN8n(httpRequest) } }, {}, env))).map(item => item.json);
  return { out, calls, report: out.find(item => item.campaign_id === 'c1') };
}
const rpcCalls = (calls, name) => calls.filter(call => call.url.endsWith('/rpc/' + name));

test('código versionado é o fluxo por lease (não o worker legado)', () => {
  assert.match(code, /broadcast_claim_due_campaigns/);
  assert.match(code, /broadcast_claim_batch/);
  assert.match(code, /detectOptOuts/);
  assert.doesNotMatch(code, /input\.command !== 'broadcast_campaign'/);
});

test('canal identificado por config.instance_name, sem diferenciar caixa, e envio com id do provedor', async () => {
  const { out, calls } = await execute({ channels: [{ external_id: '5511', config: { instance_name: 'Nubia-Oficial' } }] });
  const report = out.find(item => item.campaign_id === 'c1');
  assert.equal(report.sent, 1, JSON.stringify(report));
  assert.equal(calls.filter(call => String(call.url).includes('evo.test')).length, 1);
  assert.equal(rpcCalls(calls, 'broadcast_record_result')[0].body.p_status, 'sent');
  assert.ok(calls.findIndex(call => call.url.endsWith('/rpc/broadcast_begin_send_paced')) < calls.findIndex(call => call.url.includes('evo.test')));
});

test('o próximo envio é agendado dentro do intervalo de proteção (acima de 40 minutos)', async () => {
  const { calls } = await execute({ channels: [{ external_id: 'nubia-oficial', config: {} }] });
  const next = rpcCalls(calls, 'broadcast_schedule_next')[0].body.p_delay_seconds;
  assert.equal(rpcCalls(calls, 'broadcast_begin_send_paced')[0].body.p_delay_seconds, next);
  assert.ok(next >= 2460 && next <= 3300, 'atraso ' + next);
  assert.ok(next > 40 * 60);
});

// 24/12/2026: o disparo segue o mesmo horário de silêncio dos follow-ups (settings.follow_up_quiet_hours, padrão 21h às 6h
// no fuso do tenant). A campanha não pausa nem falha: o próximo envio fica para o fim da janela.
const evoCalls = calls => calls.filter(call => String(call.url).includes('evo.test'));
const deferrals = calls => calls.filter(call => call.method === 'PATCH' && call.url.includes('/broadcast_campaigns?'));

test('no horário de silêncio nenhum destinatário é reservado e a campanha continua sozinha às 6h', async () => {
  const { report, calls } = await execute({ now: '2026-11-13T01:30:00Z' });
  assert.equal(evoCalls(calls).length, 0);
  assert.equal(rpcCalls(calls, 'broadcast_claim_batch').length, 0);
  const [defer, ...others] = deferrals(calls);
  assert.equal(others.length, 0);
  assert.equal(defer.body.next_send_at, '2026-11-13T09:00:00.000Z');
  assert.match(defer.url, /id=eq\.c1/);
  assert.match(defer.url, /tenant_id=eq\.t1/);
  assert.match(defer.url, /lease_token=eq\./);
  assert.equal(report.quiet_until, '2026-11-13T09:00:00.000Z');
  assert.equal(report.error, undefined);
  assert.equal(rpcCalls(calls, 'broadcast_release_campaign')[0].body.p_pause_reason, null);
});

test('a janela e o fuso são os do tenant; 6h e 20h59 já enviam', async () => {
  for (const now of ['2026-11-12T09:00:00Z', '2026-11-12T23:59:00Z']) assert.equal((await execute({ now })).report.sent, 1, now);
  const settings = { follow_up_quiet_hours: { start: '22:00', end: '08:00' } };
  assert.equal((await execute({ now: '2026-11-13T00:30:00Z', settings })).report.sent, 1);
  assert.equal((await execute({ now: '2026-11-12T10:30:00Z', settings })).report.quiet_until, '2026-11-12T11:00:00.000Z');
  assert.equal((await execute({ now: '2026-11-13T00:30:00Z', timezone: 'America/Manaus' })).report.sent, 1);
});

test('sem ler a configuração ou sem gravar o adiamento, nada é enviado e a campanha não pausa', async () => {
  for (const options of [{ settingsFail: true }, { now: '2026-11-13T01:30:00Z', deferRows: 0 }]) {
    const { report, calls } = await execute(options);
    assert.equal(evoCalls(calls).length, 0);
    assert.ok(report.error, JSON.stringify(report));
    assert.equal(rpcCalls(calls, 'broadcast_release_campaign')[0].body.p_pause_reason, null);
  }
});

test('a recusa do provedor é classificada pelo status e pelo corpo da resposta', async () => {
  const result = async delivery => {
    const { calls } = await execute({ delivery });
    const recorded = rpcCalls(calls, 'broadcast_record_result')[0]?.body, requeued = rpcCalls(calls, 'broadcast_requeue_recipient_paced')[0]?.body;
    return recorded ? [recorded.p_status, recorded.p_error] : ['requeue', requeued?.p_reason];
  };
  assert.deepEqual(await result(new HttpFailure(400, { response: { message: [{ exists: false }] } })), ['failed', 'number_not_on_whatsapp']);
  assert.equal((await result(new HttpFailure(401, {})))[0], 'requeue');
  assert.equal((await result(new HttpFailure(503, {})))[0], 'unknown');
  assert.equal((await result({ statusCode: 201, headers: {}, body: {} }))[0], 'unknown');
});

test('limite do Gemini na leitura de quem pediu para sair é registrado como limite, não como queda de rede', async () => {
  const { calls } = await execute({ settings: { ai_model: 'gemini-2.5-flash' }, gemini: new HttpFailure(429, { error: { status: 'RESOURCE_EXHAUSTED' } }),
    reviews: [{ event_id: 'e1', tenant_id: 't1', tenant_slug: 'nubia', channel_type: 'whatsapp', broadcast_message: 'Oi', message_text: 'não quero' }] });
  assert.equal(rpcCalls(calls, 'magia_gemini_release')[0].body.p_outcome, 'rate_limit');
});

test('instância que não pertence ao tenant pausa a campanha sem enviar', async () => {
  const { out, calls } = await execute({ channels: [{ external_id: 'outra', config: { instance_name: 'outra' } }] });
  const report = out.find(item => item.campaign_id === 'c1');
  assert.equal(report.paused, 'whatsapp_credentials_missing');
  assert.equal(calls.filter(call => String(call.url).includes('evo.test')).length, 0);
});
