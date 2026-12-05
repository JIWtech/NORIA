// Arte Bronze: configuração das mensagens automáticas de agendamento (clients/arte_bronze/08_mensagens_agendamento.sql).
// Ponta a ponta local: a configuração aplicada no PGlite, a migração pendente e o despachante n8n de verdade, com o
// HTTP trocado por chamadas ao banco local e um Evolution falso. Nada sai para a rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const CONFIG = 'clients/arte_bronze/08_mensagens_agendamento.sql';
const CONFIG_ROLLBACK = 'clients/arte_bronze/08_mensagens_agendamento_rollback.sql';
const dispatcher = read('n8n/code/whatsapp_appointment_messages_dispatch.js');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const tenant = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const chat = '5521988887777@s.whatsapp.net';

async function setup({ outcomeTracking = true } = {}) {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.role() returns text language sql as $$select 'service_role'::text$$;
    create table tenants(id uuid primary key, slug text, status text, deleted_at timestamptz);
    create table tenant_settings(tenant_id uuid primary key references tenants(id), timezone text, settings jsonb default '{}', updated_at timestamptz);
    create table appointments(id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), title text not null,
      starts_at timestamptz not null, ends_at timestamptz, status text default 'scheduled', metadata jsonb default '{}',
      channel_type text default 'manual', external_conversation_id text, contact_name text,
      created_at timestamptz default now(), updated_at timestamptz default now());
    create table channel_events(id uuid primary key default gen_random_uuid(), tenant_id uuid);
    create function broadcast_contact_key(p_external text) returns text language sql immutable as
      $$ select nullif(lower(regexp_replace(trim(coalesce(p_external, '')), '@(s\\.whatsapp\\.net|c\\.us)$', '')), '') $$;
    create table broadcast_opt_outs(tenant_id uuid, channel_type text, contact_key text);
    insert into tenants values ('${tenant}', 'arte_bronze', 'active', null);`);
  // Silêncio desligado só no teste, para não depender da hora em que a suíte roda.
  await db.query("insert into tenant_settings(tenant_id, timezone, settings) values ($1, 'America/Sao_Paulo', $2)",
    [tenant, { appointment_outcome_tracking: outcomeTracking, follow_up_quiet_hours: { start: '00:00', end: '00:00' }, ai_enabled: false }]);
  await db.exec(read('supabase/migrations_pending_review/20261205150000_appointment_messages.sql'));
  return db;
}
const settings = async db => (await db.query('select settings from tenant_settings where tenant_id = $1', [tenant])).rows[0].settings;
async function dueAppointments(db) {
  await db.query(`insert into appointments(tenant_id, title, starts_at, ends_at, status, channel_type, external_conversation_id, contact_name, metadata, created_at)
    values ($1, 'Máquina 360', now() - interval '26 hours', now() - interval '25 hours', 'completed', 'whatsapp', $2, 'Ana Paula Lima', $3, now() - interval '5 days'),
           ($1, 'Máquina Express', now() + interval '23 hours', now() + interval '24 hours', 'confirmed', 'whatsapp', '5521977776666@s.whatsapp.net', 'Bia', $4, now() - interval '5 days')`,
    [tenant, chat, { services: ['Máquina 360'] }, { services: ['Máquina Express'] }]);
}

// O despachante de verdade, com o HTTP ligado ao PGlite (RPCs) e a um Evolution falso.
async function dispatch(db) {
  const sends = [];
  const call = async (sql, args) => (await db.query(sql, args)).rows;
  const request = async ({ url, method, body }) => {
    const u = new URL(url), name = u.pathname.split('/').at(-1);
    if (name === 'magia_claim_appointment_messages') return call('select * from magia_claim_appointment_messages($1)', [body.p_limit]);
    if (name === 'magia_check_appointment_message') return (await call('select magia_check_appointment_message($1, $2) as v', [body.p_job, body.p_lease]))[0].v;
    if (name === 'magia_finish_appointment_message') {
      return (await call('select magia_finish_appointment_message($1, $2, $3, $4, $5) as v', [body.p_job, body.p_lease, body.p_status, body.p_event, body.p_error]))[0].v;
    }
    if (name === 'magia_release_appointment_message') return (await call('select magia_release_appointment_message($1, $2) as v', [body.p_job, body.p_lease]))[0].v;
    if (name === 'channels') return [{ external_id: 'testes_arte_bronze', config: {} }];
    if (name === 'channel_events' && method === 'GET') return [{ stage: 'Agendamento confirmado' }];
    if (name === 'channel_events' && method === 'POST') return call('insert into channel_events(id, tenant_id) values ($1, $2) returning id', [randomUUID(), body.tenant_id]);
    if (u.hostname === 'evo.test') { sends.push(body); return { key: { id: 'wamid-' + sends.length } }; }
    throw new Error('Unexpected ' + method + ' ' + url);
  };
  const result = await new AsyncFunction('$env', dispatcher).call({ helpers: { httpRequest: request } }, {
    SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'fake', EVOLUTION_API_URL_ARTE_BRONZE: 'https://evo.test',
    EVOLUTION_API_KEY_ARTE_BRONZE: 'fake', EVOLUTION_INSTANCE_ARTE_BRONZE: 'testes_arte_bronze' });
  return { result: result.map(item => item.json), sends };
}

test('Arte Bronze: as duas mensagens nascem desligadas e nada sai', async () => {
  const db = await setup();
  try {
    await db.exec(read(CONFIG));
    const messages = (await settings(db)).appointment_messages;
    assert.equal(messages.aftercare.enabled, false);
    assert.equal(messages.reminder.enabled, false);
    await dueAppointments(db);
    const { result, sends } = await dispatch(db);
    assert.deepEqual(result, []);
    assert.deepEqual(sends, []);
  } finally { await db.close(); }
});

test('Arte Bronze ligada: pós-atendimento com os cuidados e o convite de manutenção, lembrete com o preparo, sem valor em reais', async () => {
  const db = await setup();
  try {
    await db.exec(read(CONFIG));
    await db.query(`update tenant_settings set settings = jsonb_set(jsonb_set(settings,
      '{appointment_messages,aftercare,enabled}', 'true'), '{appointment_messages,reminder,enabled}', 'true') where tenant_id = $1`, [tenant]);
    await dueAppointments(db);
    const { result, sends } = await dispatch(db);
    assert.deepEqual(result.map(item => [item.kind, item.status]).sort(), [['aftercare', 'sent'], ['reminder', 'sent']]);
    const aftercare = sends.find(item => item.number === '5521988887777').text;
    const reminder = sends.find(item => item.number === '5521977776666').text;
    assert.match(aftercare, /^Oi, Ana!/);
    for (const care of [/hidratante gelado/i, /pós-sol/i, /protetor solar/i, /banho quente por 2 dias/i, /manutenção/i, /5 e 15 dias/]) {
      assert.match(aftercare, care);
    }
    assert.match(reminder, /^Oi, Bia!/);
    assert.match(reminder, /Máquina Express/);
    assert.match(reminder, /banho tomado/);
    for (const text of [aftercare, reminder]) assert.doesNotMatch(text, /R\$|reais|\d+,\d{2}/i);
    assert.deepEqual((await dispatch(db)).sends, [], 'a segunda rodada não reenvia');
  } finally { await db.close(); }
});

test('Arte Bronze: o SQL confere o registro de desfecho e não sobrescreve configuração existente', async () => {
  const off = await setup({ outcomeTracking: false });
  try {
    await assert.rejects(off.exec(read(CONFIG)), /ARTE_BRONZE_OUTCOME_TRACKING_OFF/);
    await off.exec('rollback'); // o script abriu a transação; o erro a deixou abortada
    assert.equal((await settings(off)).appointment_messages, undefined);
  } finally { await off.close(); }
  const db = await setup();
  try {
    await db.exec(read(CONFIG));
    await assert.rejects(db.exec(read(CONFIG)), /ARTE_BRONZE_APPOINTMENT_MESSAGES_ALREADY_SET/);
  } finally { await db.close(); }
});

test('Arte Bronze: o rollback tira só a chave nova e permite reaplicar', async () => {
  const db = await setup();
  try {
    const before = await settings(db);
    await db.exec(read(CONFIG));
    await db.exec(read(CONFIG_ROLLBACK));
    assert.deepEqual(await settings(db), before);
    await db.exec(read(CONFIG_ROLLBACK));
    await db.exec(read(CONFIG));
    assert.equal((await settings(db)).appointment_messages.aftercare.enabled, false);
  } finally { await db.close(); }
});
