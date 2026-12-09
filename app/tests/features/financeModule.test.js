import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

// Migração do Financeiro (20261208120000_finance_module.sql) num Postgres real (PGlite): acesso só com o módulo ligado
// e para dono/gerente, valoração pelo catálogo e pelos preços manuais, sinais de valor da NORIA e rollback.
const migration = fs.readFileSync(new URL('../../../supabase/migrations/20261208120000_finance_module.sql', import.meta.url), 'utf8');
const rollback = fs.readFileSync(new URL('../../../supabase/migrations_pending_review/20261208120000_finance_module.rollback.sql', import.meta.url), 'utf8');

const T1 = '00000000-0000-0000-0000-0000000000a1';
const T2 = '00000000-0000-0000-0000-0000000000a2';
const OWNER = '00000000-0000-0000-0000-0000000000b1';
const AGENT = '00000000-0000-0000-0000-0000000000b2';
const OTHER = '00000000-0000-0000-0000-0000000000b3';
const POLICY = '00000000-0000-0000-0000-0000000000c1';
const TZ = 'America/Sao_Paulo';
// Horário local relativo a hoje: dia (negativo = passado) e hora "HH:MM" em São Paulo.
const local = (days, hhmm) => `((date_trunc('day', now() at time zone '${TZ}') + interval '${days} days' + time '${hhmm}') at time zone '${TZ}')`;

const schema = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  create table public.tenants (id uuid primary key, slug text, status text default 'active', deleted_at timestamptz);
  create table public.tenant_members (tenant_id uuid, user_id uuid, role text, status text default 'active');
  create table public.tenant_settings (tenant_id uuid primary key, timezone text, business_hours jsonb default '{}', settings jsonb default '{}');
  create table public.tenant_service_catalog (tenant_id uuid, external_id text, name text, category text, price numeric, active boolean default true);
  create table public.appointments (id uuid primary key default gen_random_uuid(), tenant_id uuid, starts_at timestamptz, created_at timestamptz,
    status text, metadata jsonb default '{}', created_by uuid, channel_type text default 'whatsapp', external_conversation_id text);
  create table public.channel_events (id uuid primary key default gen_random_uuid(), tenant_id uuid, created_at timestamptz,
    direction text, sender_type text, external_conversation_id text);
  create table public.follow_up_jobs (id uuid primary key default gen_random_uuid(), tenant_id uuid, policy_id uuid,
    external_conversation_id text, status text, sent_event_id uuid, updated_at timestamptz);
  create table public.sales_leads (id uuid primary key default gen_random_uuid(), tenant_id uuid, stage_key text,
    deposit_cents bigint, hot boolean default false, updated_at timestamptz);
  grant usage on schema auth to authenticated;
  grant select on all tables in schema public to authenticated;
`;

const seed = `
  insert into public.tenants (id, slug) values ('${T1}', 'salao'), ('${T2}', 'outro');
  insert into public.tenant_members values ('${T1}', '${OWNER}', 'owner', 'active'), ('${T1}', '${AGENT}', 'agent', 'active'),
    ('${T2}', '${OTHER}', 'owner', 'active');
  insert into public.tenant_settings values ('${T1}', '${TZ}',
    '{"holidays":["12-25"],"schedule":{"domingo":{"start":"08:00","end":"18:00"},"segunda":{"start":"08:00","end":"18:00"},"terca":{"start":"08:00","end":"18:00"},"quarta":{"start":"08:00","end":"18:00"},"quinta":{"start":"08:00","end":"18:00"},"sexta":{"start":"08:00","end":"18:00"},"sabado":{"start":"08:00","end":"18:00"}}}', '{}');
  insert into public.tenant_service_catalog values
    ('${T1}', 'maquina_360', 'Máquina 360', 'Bronze', 110, true),
    ('${T1}', 'corte', 'Corte', 'Cabelo', 140, true),
    ('${T1}', 'escova', 'Escova', 'Cabelo', 60, true),
    ('${T1}', 'antigo', 'Serviço antigo', 'Outros', 999, false),
    ('${T2}', 'corte', 'Corte', 'Cabelo', 1, true);
  -- Concluído, marcado pela IA às 22h30 (fora do horário) um dia depois de um follow-up.
  insert into public.appointments (tenant_id, starts_at, created_at, status, metadata, external_conversation_id) values
    ('${T1}', ${local(-5, '10:00')}, ${local(-6, '22:30')}, 'completed', '{"services":["maquina 360"],"source":"ai_appointment_request"}', '5521900000001@s.whatsapp.net'),
    ('${T1}', ${local(-3, '11:00')}, ${local(-4, '10:00')}, 'confirmed', '{"services":["Corte","Escova"]}', '5521900000002'),
    ('${T1}', ${local(-2, '15:00')}, ${local(-3, '10:00')}, 'cancelled', '{"services":["Inexistente"],"source":"ai_conversation"}', '5521900000003'),
    ('${T1}', ${local(-1, '09:00')}, ${local(-2, '09:00')}, 'no_show', '{"service_id":"corte","source":"capacity_reservation"}', '5521900000004'),
    ('${T1}', ${local(10, '09:00')}, ${local(-1, '09:00')}, 'pending_confirmation', '{"services":["Corte"],"source":"ai_appointment_request"}', '5521900000005'),
    ('${T1}', ${local(-200, '09:00')}, ${local(-201, '09:00')}, 'completed', '{"services":["Corte"]}', '5521900000006'),
    ('${T2}', ${local(-5, '10:00')}, ${local(-6, '10:00')}, 'completed', '{"services":["Corte"]}', '5521900000009');
  update public.appointments set created_by = '${OWNER}' where external_conversation_id = '5521900000002';
  insert into public.follow_up_jobs (tenant_id, policy_id, external_conversation_id, status, updated_at) values
    ('${T1}', '${POLICY}', '5521900000001@s.whatsapp.net', 'sent', ${local(-7, '12:00')}),
    ('${T1}', '${POLICY}', '5521900000007@s.whatsapp.net', 'sent', ${local(-7, '12:00')}),
    ('${T1}', '${POLICY}', '5521900000008@s.whatsapp.net', 'cancelled', ${local(-7, '12:00')});
  insert into public.channel_events (tenant_id, created_at, direction, sender_type, external_conversation_id) values
    ('${T1}', ${local(-6, '22:29')}, 'inbound', 'contact', '5521900000001@s.whatsapp.net'),
    ('${T1}', ${local(-6, '22:29')} + interval '30 seconds', 'outbound', 'assistant', '5521900000001@s.whatsapp.net'),
    ('${T1}', ${local(-4, '10:00')}, 'inbound', 'contact', '5521900000002@s.whatsapp.net'),
    ('${T1}', ${local(-4, '10:00')} + interval '60 seconds', 'outbound', 'assistant', '5521900000002@s.whatsapp.net'),
    ('${T1}', ${local(-4, '10:05')}, 'outbound', 'agent', '5521900000002@s.whatsapp.net'),
    ('${T1}', ${local(-6, '12:00')}, 'inbound', 'contact', '5521900000007@s.whatsapp.net'),
    ('${T2}', ${local(-4, '10:00')}, 'inbound', 'contact', '5521900000009@s.whatsapp.net');
  insert into public.sales_leads (tenant_id, stage_key, deposit_cents, hot, updated_at) values
    ('${T1}', 'sales_closed', 50000, false, ${local(-3, '10:00')}),
    ('${T1}', 'sales_qualifying', 0, true, ${local(-3, '10:00')}),
    ('${T1}', 'sales_closed', 0, false, ${local(-300, '10:00')});
`;

async function setup() {
  const db = new PGlite();
  await db.exec(schema);
  await db.exec(seed);
  await db.exec(migration);
  return db;
}
async function as(db, user, sql, params = []) {
  await db.exec(`select set_config('request.jwt.claim.sub', '${user}', false); set role authenticated;`);
  try { return await db.query(sql, params); } finally { await db.exec('reset role;'); }
}
const report = (db, user, tenant = T1) => as(db, user,
  `select public.finance_report($1, now() - interval '30 days', now() + interval '1 day') as r`, [tenant]).then(res => res.rows[0].r);

test('Financeiro: só aparece e responde com o módulo ligado, para dono ou gerente do próprio cliente', async () => {
  const db = await setup();
  try {
    await assert.rejects(report(db, OWNER), /FINANCE_FORBIDDEN/, 'módulo desligado bloqueia até o dono');
    await db.exec(`insert into public.tenant_modules (tenant_id, module_key, enabled, enabled_at) values ('${T1}', 'finance', true, now())`);
    assert.ok(await report(db, OWNER));
    await assert.rejects(report(db, AGENT), /FINANCE_FORBIDDEN/, 'atendente não vê o Financeiro');
    await assert.rejects(report(db, OTHER), /FINANCE_FORBIDDEN/, 'dono de outro cliente não vê');
    await assert.rejects(report(db, OTHER, T2), /FINANCE_FORBIDDEN/, 'módulo é por cliente');
    await db.exec(`update public.tenant_members set role = 'manager' where user_id = '${AGENT}'`);
    assert.ok(await report(db, AGENT), 'gerente vê');
    await assert.rejects(as(db, OWNER, `select public.finance_report($1, now(), now() - interval '1 day')`, [T1]), /FINANCE_INVALID_PERIOD/);

    // O painel lê os módulos do próprio cliente, mas não consegue se autoativar.
    const visible = await as(db, OTHER, 'select * from public.tenant_modules');
    assert.equal(visible.rows.length, 0);
    await assert.rejects(as(db, OWNER, `update public.tenant_modules set enabled = false where tenant_id = '${T1}'`), /permission denied/);
    await assert.rejects(as(db, OTHER, `insert into public.tenant_modules (tenant_id, module_key, enabled) values ('${T2}', 'finance', true)`), /permission denied/);
  } finally { await db.close(); }
});

test('Financeiro: premissas e preços manuais só para quem tem acesso; quem alterou vem do banco', async () => {
  const db = await setup();
  try {
    await db.exec(`insert into public.tenant_modules (tenant_id, module_key, enabled) values ('${T1}', 'finance', true)`);
    await as(db, OWNER, `insert into public.tenant_finance_settings (tenant_id, average_ticket_cents, attendance_rate, updated_by)
      values ($1, 9000, 80, '${OTHER}')`, [T1]);
    const saved = (await db.query(`select average_ticket_cents, attendance_rate::float as rate, updated_by from public.tenant_finance_settings`)).rows[0];
    assert.deepEqual({ ...saved, average_ticket_cents: Number(saved.average_ticket_cents) }, { average_ticket_cents: 9000, rate: 80, updated_by: OWNER });
    await as(db, OWNER, `insert into public.tenant_finance_service_prices (tenant_id, service_name, price_cents) values ($1, ' ESCOVA ', 5000)`, [T1]);
    await assert.rejects(as(db, OWNER, `insert into public.tenant_finance_service_prices (tenant_id, service_name, price_cents) values ($1, 'escova', 1)`, [T1]), /duplicate key/);
    await assert.rejects(as(db, AGENT, `insert into public.tenant_finance_service_prices (tenant_id, service_name, price_cents) values ($1, 'Corte', 1)`, [T1]), /row-level security/);
    await assert.rejects(as(db, OTHER, `insert into public.tenant_finance_settings (tenant_id) values ($1)`, [T1]), /row-level security/);
    assert.equal((await as(db, AGENT, 'select * from public.tenant_finance_service_prices')).rows.length, 0, 'atendente não lê preços');
    await assert.rejects(as(db, OWNER, `update public.tenant_finance_settings set attendance_rate = 150`), /check constraint/);
  } finally { await db.close(); }
});

test('Financeiro: relatório valora pelo catálogo e pelo preço manual, separa origem, fora do horário e follow-up', async () => {
  const db = await setup();
  try {
    await db.exec(`insert into public.tenant_modules (tenant_id, module_key, enabled) values ('${T1}', 'finance', true);
      insert into public.tenant_finance_service_prices (tenant_id, service_name, price_cents) values ('${T1}', 'Escova', 5000);`);
    const r = await report(db, OWNER);
    assert.equal(r.timezone, TZ);
    assert.equal(r.business_hours_known, true);
    assert.equal(r.settings.saved, false);
    assert.equal(r.settings.attendance_rate, 85);
    assert.deepEqual(r.catalog.map(c => c.name), ['Corte', 'Escova', 'Máquina 360'], 'só catálogo ativo e do próprio cliente');

    const byChat = Object.fromEntries(r.appointments.map(a => [a.status, a]));
    assert.equal(r.appointments.length, 5, 'período + agenda futura; nada de outro cliente nem fora do intervalo');
    assert.deepEqual(byChat.completed.items, [{ name: 'maquina 360', category: 'Bronze', price_cents: 11000, basis: 'catalogo' }]);
    assert.equal(byChat.completed.origin, 'ia');
    assert.equal(byChat.completed.booked_off_hours, true);
    assert.equal(byChat.completed.after_follow_up, true, 'conversa com follow-up um dia antes, chave sem o sufixo do WhatsApp');
    assert.deepEqual(byChat.confirmed.items.map(i => [i.name, i.price_cents, i.basis]), [['Corte', 14000, 'catalogo'], ['Escova', 5000, 'manual']]);
    assert.equal(byChat.confirmed.origin, 'painel');
    assert.equal(byChat.confirmed.booked_off_hours, false);
    assert.equal(byChat.confirmed.after_follow_up, false);
    assert.deepEqual(byChat.cancelled.items, [{ name: 'Inexistente', category: null, price_cents: null, basis: 'sem_preco' }]);
    assert.deepEqual(byChat.no_show.items.map(i => [i.name, i.price_cents]), [['Corte', 14000]], 'service_id resolve pelo catálogo');
    assert.equal(byChat.no_show.origin, 'ia');
    assert.equal(byChat.pending_confirmation.in_period, false, 'agenda futura vem marcada fora do período');
    assert.equal(byChat.completed.in_period, true);

    assert.equal(r.responsiveness.ai_median_seconds, 45);
    assert.equal(r.responsiveness.off_hours_inbound, 1);
    assert.equal(r.responsiveness.off_hours_conversations_answered, 1);
    assert.deepEqual(r.follow_up, { window_days: 7, sent: 2, replied: 2 });
    const totals = r.activity.reduce((acc, d) => ({ inbound: acc.inbound + d.inbound, ai: acc.ai + d.ai_replies, human: acc.human + d.human_replies }),
      { inbound: 0, ai: 0, human: 0 });
    assert.deepEqual(totals, { inbound: 3, ai: 2, human: 1 });
    assert.deepEqual(r.sales.stages, { sales_closed: 1, sales_qualifying: 1 });
    assert.deepEqual(r.sales.closed.map(c => Number(c.deposit_cents)), [50000]);
    assert.equal(r.sales.hot_open, 1);
  } finally { await db.close(); }
});

test('Financeiro: horário de funcionamento nos dois formatos em uso, feriado e exceção por data', async () => {
  const db = await setup();
  try {
    const open = async (hours, ts) => (await db.query(`select public.finance_is_open($1::jsonb, $2::timestamp) as o`, [JSON.stringify(hours), ts])).rows[0].o;
    const simple = { days: ['segunda', 'terca', 'quarta', 'quinta', 'sexta'], start: '08:00', end: '18:00' };
    assert.equal(await open(simple, '2026-12-07 09:00'), true, 'segunda 9h');
    assert.equal(await open(simple, '2026-12-07 18:00'), false, 'fecha às 18h');
    assert.equal(await open(simple, '2026-12-06 10:00'), false, 'domingo fechado');
    const schedule = { holidays: ['12-25'], schedule: { sexta: { start: '07:00', end: '20:00' } }, date_hours: { '2026-12-26': { closed: true } } };
    assert.equal(await open(schedule, '2026-12-04 19:30'), true);
    assert.equal(await open(schedule, '2026-12-25 10:00'), false, 'feriado');
    assert.equal(await open(schedule, '2026-12-26 10:00'), false, 'exceção por data');
    assert.equal(await open({}, '2026-12-04 10:00'), null, 'sem horário cadastrado não afirma nada');
  } finally { await db.close(); }
});

test('Financeiro: rollback remove só o que a migração criou', async () => {
  const db = await setup();
  try {
    await db.exec(rollback);
    const left = await db.query(`select to_regclass('public.tenant_modules') as m, to_regclass('public.tenant_finance_settings') as s,
      to_regclass('public.tenant_finance_service_prices') as p, to_regprocedure('public.finance_report(uuid,timestamptz,timestamptz)') as f,
      (select count(*)::int from public.appointments) as appointments`);
    assert.deepEqual(left.rows[0], { m: null, s: null, p: null, f: null, appointments: 7 });
  } finally { await db.close(); }
});
