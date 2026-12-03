// Testes locais (PGlite) da migração 20261203190000_turn_suppression_status_performance.sql.
// Prova que os índices existem, que a migração é idempotente e que o comportamento/retorno de
// magia_turn_suppression_status e magia_turn_control_evidence permanece idêntico ao baseline.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(
  process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'),
  '@electric-sql/pglite'
));

const root = path.join(__dirname, '..');
const readSql = (rel) => fs.readFileSync(path.join(root, rel), 'utf8').replace(/notify pgrst[^;]*;/gi, '');

const MIGRATION_017 = readSql('supabase/migrations/017_whatsapp_turn_queue.sql');
const LIFECYCLE_V1 = readSql('supabase/migrations_pending_review/turn_queue_lifecycle_v1.sql');
const FROMME_V1 = readSql('supabase/migrations_pending_review/turn_control_fromme_manual_reply_v1.sql');
const PERF_MIGRATION_PATH = path.join(root, 'supabase/migrations/20261203190000_turn_suppression_status_performance.sql');

const TA = '11111111-1111-4111-8111-111111111111';
const TB = '22222222-2222-4222-8222-222222222222';
const PRINCIPAL_A = '33333333-3333-4333-8333-333333333331';
const PRINCIPAL_B = '33333333-3333-4333-8333-333333333332';
const OPERATOR_A = '33333333-3333-4333-8333-333333333333';
const OPERATOR_B = '33333333-3333-4333-8333-333333333334';
const SOURCE_A = '44444444-4444-4444-8444-444444444441';
const SOURCE_B = '44444444-4444-4444-8444-444444444442';
const TOKEN_A = '55555555-5555-4555-8555-555555555551';
const TOKEN_OTHER = '55555555-5555-4555-8555-555555555559';
const INBOUND_ID = '66666666-6666-4666-8666-666666666661';
const INBOUND_ID_2 = '66666666-6666-4666-8666-666666666662';
const OUTBOUND_ID = '77777777-7777-4777-8777-777777777771';
const LEAD_ID = '88888888-8888-4888-8888-888888888881';
const APPT_ID = '99999999-9999-4999-8999-999999999991';
const DELIVERY_TOKEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const CHAT = '5511999990000@s.whatsapp.net';
const LID_CHAT = '123456789012345@lid';
const DIGEST = 'a'.repeat(64);

const T0 = '2026-12-03T10:00:00.000Z';
const T1 = '2026-12-03T10:05:00.000Z';
const T2 = '2026-12-03T10:10:00.000Z';
const TWO_DAYS_AGO = new Date(Date.now() - 2 * 86400_000).toISOString();
const TEN_DAYS_AGO = new Date(Date.now() - 10 * 86400_000).toISOString();

const STUBS = `
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create table auth.users(id uuid primary key default gen_random_uuid());
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  create table tenants(id uuid primary key, slug text, status text, deleted_at timestamptz);
  create table channels(tenant_id uuid, type text, status text, external_id text, config jsonb);
  create table channel_events(
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid,
    tenant_slug text,
    channel_type text,
    external_conversation_id text,
    external_message_id text,
    direction text,
    sender_type text,
    contact_name text,
    message_text text,
    service text,
    stage text,
    handoff boolean default false,
    ai_provider text,
    raw_payload jsonb default '{}'::jsonb,
    response_text text,
    ai_model text,
    ai_error text,
    ai_usage jsonb,
    sent_by_user text,
    delivery_status text,
    command_id text,
    created_at timestamptz default clock_timestamp(),
    unique(tenant_slug, channel_type, external_message_id)
  );
  create table tenant_members(tenant_id uuid, user_id uuid, status text, role text);
  create table tenant_settings(tenant_id uuid primary key, settings jsonb);
  create table sales_leads(
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid,
    channel_type text,
    chat_id text,
    session_id text,
    revision int default 1,
    stage_key text,
    ai_locked boolean default false
  );
  create table tenant_ai_excluded_contacts(tenant_id uuid, phone text);
  create table appointments(
    id uuid primary key default gen_random_uuid(),
    tenant_id uuid,
    channel_type text,
    external_conversation_id text,
    status text,
    metadata jsonb default '{}'::jsonb
  );
  create function public.magia_exclusion_phone_candidates(p text) returns text[] language sql immutable as $$
    select case when p is null or p = '' then array[]::text[]
      else array[regexp_replace(split_part(p, '@', 1), '[^0-9]', '', 'g')] end
  $$;
  insert into auth.users(id) values ('${PRINCIPAL_A}'), ('${PRINCIPAL_B}'), ('${OPERATOR_A}'), ('${OPERATOR_B}');
  insert into tenants values ('${TA}', 'nb_bronze', 'active', null), ('${TB}', 'outro_tenant', 'active', null);
  insert into channels values
    ('${TA}', 'whatsapp', 'active', 'nb_bronze', '{}'),
    ('${TB}', 'whatsapp', 'active', 'outro_tenant', '{}');
  insert into tenant_members values
    ('${TA}', '${OPERATOR_A}', 'active', 'operator'),
    ('${TB}', '${OPERATOR_B}', 'active', 'operator');
  insert into tenant_settings values
    ('${TA}', '{"ai_enabled": true}'::jsonb),
    ('${TB}', '{"ai_enabled": true}'::jsonb);
`;

async function bootstrap({ withPerfMigration = true, applyTwice = false } = {}) {
  const db = new PGlite();
  await db.exec(STUBS);
  await db.exec(MIGRATION_017);
  await db.exec(LIFECYCLE_V1);
  await db.exec(FROMME_V1);
  if (withPerfMigration) {
    const perfSql = fs.readFileSync(PERF_MIGRATION_PATH, 'utf8').replace(/notify pgrst[^;]*;/gi, '');
    await db.exec(perfSql);
    if (applyTwice) await db.exec(perfSql);
  }
  await db.exec(`
    insert into conversation_turn_ingress_sources(id, tenant_id, instance_name, principal_id, enabled) values
      ('${SOURCE_A}', '${TA}', 'nb_bronze', '${PRINCIPAL_A}', true),
      ('${SOURCE_B}', '${TB}', 'outro_tenant', '${PRINCIPAL_B}', true);
  `);

  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const one = async (sql, args = []) => (await q(sql, args))[0];

  const seedTurn = async ({
    tenantId = TA,
    slug = 'nb_bronze',
    instance = 'nb_bronze',
    chat = CHAT,
    token = TOKEN_A,
    boundaryId = 'initial',
    claimedAt = T1,
    messages = [{ id: 'msg-in-1', event_id: INBOUND_ID, created_at: T0 }],
    insertEvents = true,
  } = {}) => {
    if (insertEvents) {
      for (const m of messages) {
        await db.query(
          `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id,
            external_message_id, direction, sender_type, service, message_text, created_at)
           values ($1, $2, $3, 'whatsapp', $4, $5, 'inbound', 'contact', 'general', 'oi', $6)`,
          [m.event_id, tenantId, slug, chat, m.id, m.created_at || T0]
        );
      }
    }
    const claimed = messages.map(({ id, event_id }) => ({ id, event_id }));
    await db.query(
      `insert into conversation_turn_queue(tenant_id, channel_type, chat_id, instance_name, token, claimed, claimed_at, boundary_id, phase)
       values ($1, 'whatsapp', $2, $3, $4, $5::jsonb, $6, $7, 'processing')`,
      [tenantId, chat, instance, token, JSON.stringify(claimed), claimedAt, boundaryId]
    );
    return claimed;
  };

  const suppression = async (tenantId = TA, chat = CHAT, token = TOKEN_A) =>
    (await one('select public.magia_turn_suppression_status($1, $2, $3) as r', [tenantId, chat, token])).r;

  const controlEvidence = async (tenantId = TA, chat = CHAT, token = TOKEN_A, outcome = 'done') =>
    (await one('select public.magia_turn_control_evidence($1, $2, $3, $4) as r', [tenantId, chat, token, outcome])).r;

  return { db, q, one, seedTurn, suppression, controlEvidence };
}

async function runScenario(withPerfMigration, fn) {
  const h = await bootstrap({ withPerfMigration });
  try {
    return { ok: true, value: await fn(h) };
  } catch (error) {
    return { ok: false, error: error.message };
  } finally {
    await h.db.close();
  }
}

async function assertEquivalent(fn) {
  const before = await runScenario(false, fn);
  const after = await runScenario(true, fn);
  assert.deepEqual(after, before, 'resultado pós-migração deve ser idêntico ao baseline');
  return after;
}

const EXPECTED_INDEXES = [
  { tablename: 'conversation_turn_ingress_facts', indexname: 'conversation_turn_ingress_facts_tenant_chat_msg_idx' },
  { tablename: 'conversation_turn_delivery_attempts', indexname: 'conversation_turn_delivery_attempts_tenant_chat_outbound_idx' },
  { tablename: 'channel_events', indexname: 'channel_events_turn_control_outbound_idx' },
];

test('migração cria os 3 índices esperados, é idempotente e mantém magia_turn_lifecycle_status pronto', async () => {
  const before = await bootstrap({ withPerfMigration: false });
  try {
    const existingBefore = await before.q(
      `select tablename, indexname from pg_indexes where schemaname = 'public' and indexname = any($1::text[])`,
      [EXPECTED_INDEXES.map((i) => i.indexname)]
    );
    assert.deepEqual(existingBefore, [], 'baseline não deve conter os índices novos');
  } finally {
    await before.db.close();
  }

  const after = await bootstrap({ withPerfMigration: true, applyTwice: true });
  try {
    const existingAfter = await after.q(
      `select tablename, indexname from pg_indexes where schemaname = 'public' and indexname = any($1::text[]) order by indexname`,
      [EXPECTED_INDEXES.map((i) => i.indexname)]
    );
    const expectedSorted = [...EXPECTED_INDEXES].sort((a, b) => a.indexname.localeCompare(b.indexname));
    assert.deepEqual(existingAfter, expectedSorted);

    const status = (await after.one('select public.magia_turn_lifecycle_status() as r')).r;
    assert.equal(status.contract, 'noria_turn_lifecycle_v1');
    assert.equal(status.ready, true, JSON.stringify(status));
  } finally {
    await after.db.close();
  }
});

test('equivalência: turno limpo, ai_disabled, lead_locked, ingress_facts, exclusão (@lid) e autorização', async () => {
  // 1. Turno limpo IA
  const clean = await assertEquivalent(async (h) => {
    await h.seedTurn();
    return h.suppression();
  });
  assert.deepEqual(clean.value, { contract: 'noria_turn_lifecycle_v1', evidence: {} });

  // 2. ai_disabled + lead_locked + owner_saved_contact + commercial_contact + contact_excluded via @lid + authorization
  const rich = await assertEquivalent(async (h) => {
    await h.db.query(
      `update tenant_settings set settings = $2::jsonb where tenant_id = $1`,
      [TA, JSON.stringify({
        ai_enabled: false,
        contact_exclusion_enabled: true,
        sales: { stages: { sales_human: { allow_ai: false } } },
      })]
    );
    const claimed = await h.seedTurn({ chat: LID_CHAT });
    await h.db.query(
      `insert into sales_leads(id, tenant_id, channel_type, chat_id, session_id, revision, stage_key, ai_locked)
       values ($1, $2, 'whatsapp', $3, 'initial', 3, 'sales_human', true)`,
      [LEAD_ID, TA, LID_CHAT]
    );
    await h.db.query(
      `insert into conversation_turn_ingress_facts(source_id, tenant_id, chat_id, instance_name, external_message_id,
        body_sha256, from_me, owner_saved, business_account, phone_jid, received_at)
       values ($1, $2, $3, 'nb_bronze', 'msg-in-1', $4, false, true, true, '5511988887777@s.whatsapp.net', $5)`,
      [SOURCE_A, TA, LID_CHAT, DIGEST, T0]
    );
    await h.db.query(
      `insert into tenant_ai_excluded_contacts(tenant_id, phone) values ($1, '5511988887777')`,
      [TA]
    );
    await h.db.query(
      `insert into conversation_turn_suppression_authorizations(tenant_id, chat_id, turn_token, kind, actor_id, claimed, note, created_at)
       values ($1, $2, $3, 'non_customer', $4, $5::jsonb, 'fornecedor', $6)`,
      [TA, LID_CHAT, TOKEN_A, OPERATOR_A, JSON.stringify(claimed), T1]
    );
    return h.suppression(TA, LID_CHAT, TOKEN_A);
  });
  assert.equal(rich.ok, true);
  assert.deepEqual(Object.keys(rich.value.evidence).sort(), [
    'ai_disabled',
    'commercial_contact',
    'contact_excluded',
    'lead_locked',
    'non_customer',
    'owner_saved_contact',
  ]);
  assert.equal(rich.value.evidence.contact_excluded.phone, '5511988887777');
});

test('equivalência: human_control (atribuição e eco fromMe), persisted_handoff (delivery e sinal) e conversation_closed', async () => {
  // 1. Atribuição autenticada via painel (assign_conversation)
  const assigned = await assertEquivalent(async (h) => {
    await h.db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [OPERATOR_A]);
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, raw_payload, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'assign-1', 'outbound', 'system', 'conversation_assigned',
        '{"command":"assign_conversation","assigned_by":"Carla"}'::jsonb, $4)`,
      [OUTBOUND_ID, TA, CHAT, T0]
    );
    await h.db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    await h.seedTurn({ messages: [{ id: 'msg-in-1', event_id: INBOUND_ID, created_at: T1 }], claimedAt: T2 });
    return h.suppression();
  });
  assert.equal(assigned.value.evidence.human_control?.kind, 'human_control');
  assert.equal(assigned.value.evidence.human_control?.event_id, OUTBOUND_ID);

  // 2. Eco fromMe autenticado (manual_reply)
  const fromMe = await assertEquivalent(async (h) => {
    await h.db.query(
      `insert into conversation_turn_ingress_facts(source_id, tenant_id, chat_id, instance_name, external_message_id, body_sha256, from_me, received_at)
       values ($1, $2, $3, 'nb_bronze', 'fromme-1', $4, true, $5)`,
      [SOURCE_A, TA, CHAT, DIGEST, T0]
    );
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, ai_provider, raw_payload, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'fromme-1', 'outbound', 'agent', 'manual_reply', 'human_operator',
        '{"outbound_origin":"whatsapp_fromMe"}'::jsonb, $4)`,
      [OUTBOUND_ID, TA, CHAT, T0]
    );
    await h.seedTurn({ messages: [{ id: 'msg-in-1', event_id: INBOUND_ID, created_at: T1 }], claimedAt: T2 });
    return h.suppression();
  });
  assert.equal(fromMe.value.evidence.human_control?.kind, 'human_control');

  // 3. persisted_handoff via delivery_attempt confirmado
  const handoffDelivery = await assertEquivalent(async (h) => {
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, handoff, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'wamid-handoff-1', 'outbound', 'assistant', 'atendimento_humano', true, $4)`,
      [OUTBOUND_ID, TA, CHAT, T0]
    );
    await h.db.query(
      `insert into conversation_turn_delivery_attempts(tenant_id, channel_type, chat_id, session_id, turn_token, status, outbound_event_id, provider_message_id)
       values ($1, 'whatsapp', $2, 'initial', $3, 'confirmed', $4, 'wamid-handoff-1')`,
      [TA, CHAT, DELIVERY_TOKEN, OUTBOUND_ID]
    );
    await h.seedTurn({ messages: [{ id: 'msg-in-1', event_id: INBOUND_ID, created_at: T1 }], claimedAt: T2 });
    return h.suppression();
  });
  assert.equal(handoffDelivery.value.evidence.human_control?.kind, 'persisted_handoff');

  // 4. persisted_handoff via appointment_payment_confirmed (com appointments)
  const paymentConfirmed = await assertEquivalent(async (h) => {
    await h.db.query(
      `insert into appointments(id, tenant_id, channel_type, external_conversation_id, status, metadata)
       values ($1, $2, 'whatsapp', $3, 'confirmed', '{"signal_confirmation_state":"sent","confirmation_message_id":"wamid-pay-1"}'::jsonb)`,
      [APPT_ID, TA, CHAT]
    );
    await h.db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [OPERATOR_A]);
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, raw_payload, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'wamid-pay-1', 'outbound', 'system', 'appointment_payment_confirmed', $4::jsonb, $5)`,
      [OUTBOUND_ID, TA, CHAT, JSON.stringify({ command: 'confirm_payment_signal', confirmed_by: 'Carla', appointment_id: APPT_ID }), T0]
    );
    await h.db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    await h.seedTurn({ messages: [{ id: 'msg-in-1', event_id: INBOUND_ID, created_at: T1 }], claimedAt: T2 });
    return h.suppression();
  });
  assert.equal(paymentConfirmed.value.evidence.human_control?.kind, 'persisted_handoff');

  // 5. conversation_closed cobrindo todas as mensagens claimed
  const closed = await assertEquivalent(async (h) => {
    await h.seedTurn({
      messages: [
        { id: 'msg-in-1', event_id: INBOUND_ID, created_at: T0 },
        { id: 'msg-in-2', event_id: INBOUND_ID_2, created_at: T0 },
      ],
      claimedAt: T1,
    });
    await h.db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [OPERATOR_A]);
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, raw_payload, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'close-1', 'outbound', 'system', 'conversation_closed',
        '{"command":"close_conversation","closed_by":"Carla"}'::jsonb, $4)`,
      [OUTBOUND_ID, TA, CHAT, T2]
    );
    await h.db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    return h.suppression();
  });
  assert.equal(closed.value.evidence.conversation_closed?.kind, 'conversation_closed');
  assert.deepEqual(closed.value.evidence.conversation_closed?.claimed_event_ids, [INBOUND_ID, INBOUND_ID_2]);

  // 6. conversation_closed mais antigo que uma mensagem claimed não fecha o lote
  const closedOlder = await assertEquivalent(async (h) => {
    await h.seedTurn({
      messages: [
        { id: 'msg-in-1', event_id: INBOUND_ID, created_at: T0 },
        { id: 'msg-in-2', event_id: INBOUND_ID_2, created_at: T2 },
      ],
      claimedAt: T1,
    });
    await h.db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [OPERATOR_A]);
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, raw_payload, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'close-old', 'outbound', 'system', 'conversation_closed',
        '{"command":"close_conversation","closed_by":"Carla"}'::jsonb, $4)`,
      [OUTBOUND_ID, TA, CHAT, T1]
    );
    await h.db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    return h.suppression();
  });
  assert.deepEqual(closedOlder.value.evidence, {});
});

test('equivalência: regra de 7 dias (TURN_CONTROL_ORIGIN_REQUIRED) e token obsoleto (STALE_SUPPRESSION_TURN)', async () => {
  // Legado sem origem há 2 dias -> erro TURN_CONTROL_ORIGIN_REQUIRED
  const recentUnproven = await assertEquivalent(async (h) => {
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'legacy-recent', 'outbound', 'system', 'conversation_assigned', $4)`,
      [OUTBOUND_ID, TA, CHAT, TWO_DAYS_AGO]
    );
    await h.seedTurn();
    return h.suppression();
  });
  assert.equal(recentUnproven.ok, false);
  assert.match(recentUnproven.error, /TURN_CONTROL_ORIGIN_REQUIRED/);

  // Legado sem origem há 10 dias -> liberado para IA
  const oldUnproven = await assertEquivalent(async (h) => {
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'legacy-old', 'outbound', 'system', 'conversation_assigned', $4)`,
      [OUTBOUND_ID, TA, CHAT, TEN_DAYS_AGO]
    );
    await h.seedTurn();
    return h.suppression();
  });
  assert.equal(oldUnproven.ok, true);
  assert.deepEqual(oldUnproven.value.evidence, {});

  // Token obsoleto -> STALE_SUPPRESSION_TURN
  const stale = await assertEquivalent(async (h) => {
    await h.seedTurn();
    return h.suppression(TA, CHAT, TOKEN_OTHER);
  });
  assert.equal(stale.ok, false);
  assert.match(stale.error, /STALE_SUPPRESSION_TURN/);
});

test('equivalência em casos-limite de UUID: event_id e appointment_id malformados não geram erro de cast', async () => {
  // event_id não-UUID em claimed -> magia_turn_control_evidence retorna null (sem erro 22P02)
  const badEventId = await assertEquivalent(async (h) => {
    await h.seedTurn({
      messages: [{ id: 'msg-bad', event_id: 'nao-e-uuid' }],
      insertEvents: false,
    });
    return {
      control: await h.controlEvidence(),
      suppression: await h.suppression(),
    };
  });
  assert.equal(badEventId.ok, true);
  assert.equal(badEventId.value.control, null);
  assert.deepEqual(badEventId.value.suppression.evidence, {});

  // event_id com letras maiúsculas -> mesma semântica case-sensitive de c.id::text
  const upperEventId = await assertEquivalent(async (h) => {
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id,
        external_message_id, direction, sender_type, service, message_text, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'msg-up', 'inbound', 'contact', 'general', 'oi', $4)`,
      ['66666666-6666-4666-8666-66666666666a', TA, CHAT, T0]
    );
    await h.seedTurn({
      messages: [{ id: 'msg-up', event_id: '66666666-6666-4666-8666-66666666666A' }],
      insertEvents: false,
    });
    return h.controlEvidence();
  });
  assert.equal(upperEventId.ok, true);
  assert.equal(upperEventId.value, null);

  // appointment_id malformado em appointment_payment_confirmed -> retorna unproven (sem erro de cast)
  const badApptId = await assertEquivalent(async (h) => {
    await h.db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [OPERATOR_A]);
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, raw_payload, created_at)
       values ($1, $2, 'nb_bronze', 'whatsapp', $3, 'wamid-bad-appt', 'outbound', 'system', 'appointment_payment_confirmed',
        '{"command":"confirm_payment_signal","confirmed_by":"Carla","appointment_id":"not-a-uuid"}'::jsonb, $4)`,
      [OUTBOUND_ID, TA, CHAT, T0]
    );
    await h.db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    await h.seedTurn({ messages: [{ id: 'msg-in-1', event_id: INBOUND_ID, created_at: T1 }], claimedAt: T2 });
    return h.controlEvidence();
  });
  assert.equal(badApptId.ok, true);
  assert.deepEqual(badApptId.value, { kind: 'unproven' });
});

test('isolamento multi-tenant: controles, fatos e tentativas do Tenant B não interferem no Tenant A', async () => {
  const isolated = await assertEquivalent(async (h) => {
    // Tenant B tem atribuição humana, fato comercial, exclusão e delivery confirmado no MESMO chat_id e message_id.
    await h.db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [OPERATOR_B]);
    await h.db.query(
      `insert into channel_events(id, tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id,
        direction, sender_type, service, handoff, raw_payload, created_at)
       values ($1, $2, 'outro_tenant', 'whatsapp', $3, 'assign-b', 'outbound', 'system', 'conversation_assigned', true,
        '{"command":"assign_conversation","assigned_by":"Outro"}'::jsonb, $4)`,
      [OUTBOUND_ID, TB, CHAT, T0]
    );
    await h.db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    await h.db.query(
      `insert into conversation_turn_ingress_facts(source_id, tenant_id, chat_id, instance_name, external_message_id,
        body_sha256, from_me, owner_saved, business_account, received_at)
       values ($1, $2, $3, 'outro_tenant', 'msg-in-1', $4, false, true, true, $5)`,
      [SOURCE_B, TB, CHAT, DIGEST, T0]
    );
    await h.db.query(
      `insert into conversation_turn_delivery_attempts(tenant_id, channel_type, chat_id, session_id, turn_token, status, outbound_event_id, provider_message_id)
       values ($1, 'whatsapp', $2, 'initial', $3, 'confirmed', $4, 'assign-b')`,
      [TB, CHAT, DELIVERY_TOKEN, OUTBOUND_ID]
    );
    await h.db.query(
      `insert into tenant_ai_excluded_contacts(tenant_id, phone) values ($1, '5511999990000')`,
      [TB]
    );
    await h.db.query(
      `update tenant_settings set settings = '{"ai_enabled": true, "contact_exclusion_enabled": true}'::jsonb where tenant_id = $1`,
      [TA]
    );
    await h.seedTurn({ tenantId: TA, slug: 'nb_bronze', instance: 'nb_bronze', chat: CHAT });
    return h.suppression(TA, CHAT, TOKEN_A);
  });
  assert.equal(isolated.ok, true);
  assert.deepEqual(isolated.value, { contract: 'noria_turn_lifecycle_v1', evidence: {} });
});

test('permissões preservadas: só service_role executa magia_turn_suppression_status; control_evidence segue interna', async () => {
  const h = await bootstrap({ withPerfMigration: true });
  try {
    const perms = await h.one(`
      select
        has_function_privilege('anon', 'public.magia_turn_suppression_status(uuid,text,uuid)', 'execute') as sup_anon,
        has_function_privilege('authenticated', 'public.magia_turn_suppression_status(uuid,text,uuid)', 'execute') as sup_auth,
        has_function_privilege('service_role', 'public.magia_turn_suppression_status(uuid,text,uuid)', 'execute') as sup_srv,
        has_function_privilege('anon', 'public.magia_turn_control_evidence(uuid,text,uuid,text)', 'execute') as ctl_anon,
        has_function_privilege('authenticated', 'public.magia_turn_control_evidence(uuid,text,uuid,text)', 'execute') as ctl_auth,
        has_function_privilege('service_role', 'public.magia_turn_control_evidence(uuid,text,uuid,text)', 'execute') as ctl_srv
    `);
    assert.deepEqual(perms, {
      sup_anon: false,
      sup_auth: false,
      sup_srv: true,
      ctl_anon: false,
      ctl_auth: false,
      ctl_srv: false,
    });
  } finally {
    await h.db.close();
  }
});
