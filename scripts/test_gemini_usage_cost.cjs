// Consumo e custo do Gemini por tenant (18/12/2026).
// Rodar: node --test scripts/test_gemini_usage_cost.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('../app/node_modules/@electric-sql/pglite');
const { createSalonHelpers } = require('../n8n/sources/salon/conversation_adapter.cjs');
const { TENANT_PROFILES } = require('../n8n/sources/salon/tenant_profiles.cjs');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const A = '10000000-0000-4000-8000-00000000000a', B = '10000000-0000-4000-8000-00000000000b';
const GEMINI = 'https://generativelanguage.googleapis.com/v1beta/models/';

// ---------- registro no motor ----------
function usageModule(helpers) {
  return new Function('helpers', 'inputJson', 'supabaseUrl', 'supabaseHeaders', 'env', 'settingsFor',
    'let geminiTenantUsageSnapshot = null;\n' + read('n8n/sources/shared/gemini_usage.js')
    + '\nreturn { recordGeminiUsage, flushGeminiUsage };')(
    helpers, { tenant_id: A }, route => 'https://db.test' + route, () => ({ apikey: 'x' }), () => '', () => ({}));
}

test('soma raciocínio na saída, guarda o cache e grava uma vez só no fim', async () => {
  const sent = [];
  const usage = usageModule({ httpRequest: async options => { sent.push(options); return null; } });
  usage.recordGeminiUsage({ model: 'gemini-3.6-flash', operation: 'x' },
    { promptTokenCount: 8000, cachedContentTokenCount: 6000, candidatesTokenCount: 100, thoughtsTokenCount: 900 });
  usage.recordGeminiUsage({ model: 'gemini-3.6-flash', operation: 'x' }, {});
  await usage.flushGeminiUsage();
  await usage.flushGeminiUsage();
  assert.equal(sent.length, 1);
  assert.match(sent[0].url, /\/rest\/v1\/rpc\/magia_record_ai_usage$/);
  assert.deepEqual(sent[0].body, { p_tenant: A, p_calls: [
    { model: 'gemini-3.6-flash', operation: 'x', input_tokens: 8000, cached_tokens: 6000, output_tokens: 1000 }] });
});

test('falha ao gravar o consumo nunca derruba o atendimento', async () => {
  const usage = usageModule({ httpRequest: async () => { throw new Error('PGRST202'); } });
  usage.recordGeminiUsage({ model: 'm', operation: 'x' }, { promptTokenCount: 1 });
  await assert.doesNotReject(usage.flushGeminiUsage());
});

test('no salão, quem conta é o adaptador: o revisor entra e nada é contado em dobro', async () => {
  const sent = [];
  const taken = [[{ model: 'gemini-3.6-flash', operation: 'salon_review', input_tokens: 1, cached_tokens: 0, output_tokens: 1 }], []];
  const usage = usageModule({ httpRequest: async options => { sent.push(options); }, takeGeminiUsage: () => taken.shift() });
  usage.recordGeminiUsage({ model: 'm', operation: 'x' }, { promptTokenCount: 50 });
  await usage.flushGeminiUsage();
  await usage.flushGeminiUsage();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].body.p_calls.map(call => call.operation), ['salon_review']);
});

test('o adaptador do salão registra modelo, operação e tokens de cada chamada', async () => {
  const profile = Object.values(TENANT_PROFILES)[0];
  const helpers = createSalonHelpers({ httpRequest: async () => ({ candidates: [], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 } }) },
    { tenant_id: profile.tenant_id, tenant_slug: profile.tenant_slug, instance: profile.instance, noria_engine_phase: 'single', remoteJid: 'c@s.whatsapp.net' },
    { SUPABASE_URL: 'https://db.test' }, profile);
  await helpers.httpRequest({ method: 'POST', url: GEMINI + 'gemini-3.6-flash:generateContent', body: { system_instruction: { parts: [{ text: 'qualquer' }] } } });
  assert.deepEqual(helpers.takeGeminiUsage(), [
    { model: 'gemini-3.6-flash', operation: 'salon_check', input_tokens: 10, cached_tokens: 0, output_tokens: 2 }]);
  assert.deepEqual(helpers.takeGeminiUsage(), []);
});

test('os dois motores gravam o consumo também quando o turno falha', () => {
  for (const file of ['n8n/sources/noria_core.js', 'n8n/sources/salon/salon_engine.js']) {
    assert.match(read(file).trimEnd(), /\} finally \{[^}]*await flushGeminiUsage\(\);\s*\}$/, file);
  }
});

test('toda chamada ao Gemini fora dos motores também grava o consumo, sem poder falhar o fluxo', () => {
  for (const file of ['command_router', 'broadcast_campaign_worker', 'whatsapp_follow_up_dispatch', 'whatsapp_appointment_messages_dispatch']) {
    const code = read('n8n/code/' + file + '.js');
    const calls = code.split(':generateContent').length - 1;
    // O roteador tem três chamadas e uma função só para gravar; os outros gravam no próprio lugar.
    const records = (code.match(/await recordAiUsage\(/g) || code.match(/magia_record_ai_usage/g) || []).length;
    assert.equal(records, calls, file);
    assert.match(code, /magia_record_ai_usage[\s\S]{0,600}?\.catch\(\(\) => null\)/, file);
  }
});

// ---------- banco ----------
async function database() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create table public.tenants(id uuid primary key, slug text, name text);
    grant select on public.tenants to service_role;
    insert into public.tenants values ('${A}','a','A'),('${B}','b','B');`);
  await db.exec(read('supabase/migrations_pending_review/ai_usage_cost_by_tenant_v1.sql'));
  return db;
}
const call = (model, input, cached, output, operation = 'op') => ({ model, operation, input_tokens: input, cached_tokens: cached, output_tokens: output });
const record = (db, tenant, calls) => db.query('select public.magia_record_ai_usage($1,$2::jsonb) r', [tenant, JSON.stringify(calls)]);

test('o custo fica separado por tenant e soma chamadas do mesmo dia', async () => {
  const db = await database();
  await record(db, A, [call('gemini-3.5-flash-lite', 1000000, 0, 0), call('gemini-3.5-flash-lite', 1000000, 1000000, 1000000)]);
  await record(db, A, [call('gemini-3.5-flash-lite', 1000000, 0, 0)]);
  await record(db, B, [call('gemini-3.5-flash-lite', 1000000, 0, 0)]);
  const rows = (await db.query('select tenant_slug, calls, cost_usd::float c from public.ai_cost_daily order by 1')).rows;
  assert.deepEqual(rows.map(row => [row.tenant_slug, Number(row.calls)]), [['a', 3], ['b', 1]]);
  assert.ok(Math.abs(rows[0].c - (0.30 + 0.03 + 2.50 + 0.30)) < 1e-9);
  assert.ok(Math.abs(rows[1].c - 0.30) < 1e-9);
});

test('o preço do 3.6 Flash muda em 01/01/2027 sem alterar o custo de dezembro', async () => {
  const db = await database();
  await db.exec(`insert into public.ai_usage_by_model(tenant_id,usage_date,model,operation,calls,input_tokens,cached_tokens,output_tokens)
    values ('${A}','2026-12-31','gemini-3.6-flash','r',1,1000000,0,1000000),('${A}','2027-01-01','gemini-3.6-flash','r',1,1000000,0,1000000)`);
  const rows = (await db.query('select cost_usd::float c from public.ai_cost_daily order by usage_date')).rows;
  assert.deepEqual(rows.map(row => row.c), [4.5, 9]);
});

test('modelo sem preço cadastrado aparece como pendente em vez de custo zero', async () => {
  const db = await database();
  await record(db, A, [call('modelo-novo', 10, 0, 1), call('gemini-3.5-flash-lite', 1000000, 0, 0)]);
  const [month] = (await db.query('select calls, cost_usd::float c, calls_without_price from public.ai_cost_monthly')).rows;
  assert.equal(Number(month.calls), 2);
  assert.equal(Number(month.calls_without_price), 1);
  assert.ok(Math.abs(month.c - 0.30) < 1e-9);
});

test('entrada inválida é recusada ou ignorada sem gravar número negativo', async () => {
  const db = await database();
  await assert.rejects(record(db, null, [call('m', 1, 0, 0)]), /AI_USAGE_INVALID/);
  await assert.rejects(db.query(`select public.magia_record_ai_usage('${A}','{}'::jsonb)`), /AI_USAGE_INVALID/);
  await record(db, A, [call('m', -5, 99, -1), call('', 5, 0, 0)]);
  const rows = (await db.query('select input_tokens, cached_tokens, output_tokens from public.ai_usage_by_model')).rows;
  assert.deepEqual(rows.map(row => Object.values(row).map(Number)), [[0, 0, 0]]);
});

test('cliente e visitante não leem nem gravam o custo; só o serviço', async () => {
  const db = await database();
  for (const role of ['anon', 'authenticated']) {
    for (const object of ['ai_usage_by_model', 'ai_model_prices', 'ai_cost_daily', 'ai_cost_monthly']) {
      const { rows } = await db.query(`select has_table_privilege('${role}','public.${object}','select') s, has_table_privilege('${role}','public.${object}','insert') i`);
      assert.deepEqual(rows[0], { s: false, i: false }, role + ' em ' + object);
    }
    const { rows } = await db.query(`select has_function_privilege('${role}','public.magia_record_ai_usage(uuid,jsonb)','execute') e`);
    assert.equal(rows[0].e, false);
  }
  await db.exec('set role service_role');
  await record(db, A, [call('gemini-3.5-flash-lite', 10, 0, 1)]);
  assert.equal((await db.query('select * from public.ai_cost_monthly')).rows.length, 1);
});

test('o rollback remove tudo o que a migração criou', async () => {
  const db = await database();
  await db.exec(read('supabase/migrations_pending_review/ai_usage_cost_by_tenant_v1_rollback.sql'));
  const { rows } = await db.query(`select to_regclass('public.ai_usage_by_model') a, to_regclass('public.ai_model_prices') b, to_regclass('public.ai_cost_daily') c`);
  assert.deepEqual(rows[0], { a: null, b: null, c: null });
});
