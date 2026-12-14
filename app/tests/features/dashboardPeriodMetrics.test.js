import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

// Números do Dashboard por período, calculados no banco (dashboard_period_metrics). O painel só carrega os eventos
// recentes, então períodos longos e "desde sempre" precisam do banco. Postgres local (PGlite), sem tocar no Supabase.
const MIGRATION = new URL('../../../supabase/migrations/20261214160000_dashboard_period_metrics.sql', import.meta.url);

let seq = 0;
function event(tenant, conversation, at, fields = {}) {
  seq += 1;
  return {
    id: `00000000-0000-0000-0000-${String(seq).padStart(12, '0')}`,
    tenant_slug: tenant, channel_type: 'whatsapp', external_conversation_id: conversation, created_at: at,
    direction: 'inbound', sender_type: 'contact', service: 'geral', stage: 'Conversas IA', ai_provider: 'gemini',
    handoff: false, raw_payload: {}, ...fields,
  };
}
const aiReply = (tenant, conversation, at, fields = {}) => event(tenant, conversation, at, {
  direction: 'outbound', sender_type: 'assistant', ...fields,
});
const handoff = { direction: 'outbound', sender_type: 'assistant', service: 'atendimento_humano', stage: 'Atendimento humano', handoff: true };

const TENANT_A = '00000000-0000-0000-0000-00000000000a';
const TENANT_B = '00000000-0000-0000-0000-00000000000b';
const MEMBER_A = '00000000-0000-0000-0000-0000000000a1';

async function database(events) {
  const db = new PGlite();
  // Ambiente mínimo do Supabase: papéis, auth.uid(), tenants e membros.
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
    create table public.tenants(id uuid primary key, slug text unique);
    create table public.tenant_members(tenant_id uuid, user_id uuid, status text);
    create table public.channel_events(
      id uuid primary key, tenant_slug text, tenant_id uuid, channel_type text, external_conversation_id text,
      created_at timestamptz, direction text, sender_type text, service text, stage text, ai_provider text,
      handoff boolean, raw_payload jsonb);
    insert into public.tenants values ('${TENANT_A}', 'a'), ('${TENANT_B}', 'b');
    insert into public.tenant_members values ('${TENANT_A}', '${MEMBER_A}', 'active'), ('${TENANT_B}', '${MEMBER_A}', 'inactive');`);
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'));
  for (const row of events) {
    await db.query(`insert into public.channel_events(id, tenant_slug, tenant_id, channel_type, external_conversation_id,
      created_at, direction, sender_type, service, stage, ai_provider, handoff, raw_payload)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [row.id, row.tenant_slug, row.tenant_id || null,
      row.channel_type, row.external_conversation_id, row.created_at, row.direction, row.sender_type, row.service,
      row.stage, row.ai_provider, row.handoff, row.raw_payload]);
  }
  await db.exec(`set role authenticated; set request.jwt.sub = '${MEMBER_A}';`);
  return db;
}

async function metrics(db, { tenant = 'a', since = null, timeZone = 'America/Sao_Paulo', bucket = 'day' } = {}) {
  const { rows } = await db.query('select public.dashboard_period_metrics($1, $2, $3, $4) as result', [tenant, since, timeZone, bucket]);
  return rows[0].result;
}

const DAY = '2026-12-14';
const at = (time, day = DAY) => `${day}T${time}Z`;

test('lead qualificado: foi para Aguardando humano, tem sinal para verificar ou passou os dados', async () => {
  const db = await database([
    event('a', 'passou@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'passou@s.whatsapp.net', at('13:01:00'), handoff),
    event('a', 'sinal@s.whatsapp.net', at('13:00:00')),
    event('a', 'sinal@s.whatsapp.net', at('13:05:00'), { service: 'pagamento_sinal', stage: 'Verificar Sinal', ai_provider: 'payment_signal' }),
    event('a', 'dados@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'dados@s.whatsapp.net', at('13:02:00'), { service: 'agendamento_pendente', stage: 'Aguardando confirmação' }),
    event('a', 'comum@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'comum@s.whatsapp.net', at('13:00:30')),
    // A equipe puxou a conversa: a mensagem da cliente chega travada no humano, sem a IA ter passado a conversa.
    event('a', 'equipe@s.whatsapp.net', at('13:00:00'), { service: 'manual_reply', stage: 'Atendimento humano', handoff: true, ai_provider: 'human_lock' }),
    event('a', 'ignorado@s.whatsapp.net', at('13:00:00'), { service: 'contact_excluded', stage: 'Atendimento humano', handoff: true, ai_provider: 'contact_exclusion' }),
    event('a', 'erro@s.whatsapp.net', at('13:00:00')),
    event('a', 'erro@s.whatsapp.net', at('13:01:00'), { direction: 'outbound', sender_type: 'system', service: 'technical_error', stage: 'Erro técnico', ai_provider: 'core_error' }),
  ]);
  const result = await metrics(db);
  assert.equal(result.conversations, 7);
  assert.equal(result.qualified, 3);
});

test('encaminhamento pelo CORE e mudança para Aguardando humano qualificam; atribuição a atendente não', async () => {
  const db = await database([
    event('a', 'pronto@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'pronto@s.whatsapp.net', at('13:01:00'), { raw_payload: { internal_actions: { ready_to_schedule: true } } }),
    event('a', 'coluna@s.whatsapp.net', at('13:00:00')),
    event('a', 'coluna@s.whatsapp.net', at('13:01:00'), { direction: 'outbound', sender_type: 'system', service: 'geral',
      raw_payload: { kanban_transition: { to_column: 'Aguardando humano' } } }),
    event('a', 'atribuida@s.whatsapp.net', at('13:00:00')),
    event('a', 'atribuida@s.whatsapp.net', at('13:01:00'), { direction: 'outbound', sender_type: 'system', service: 'geral',
      handoff: true, raw_payload: { assignee: { name: 'Ana' } } }),
    event('a', 'falso@s.whatsapp.net', at('13:00:00'), { raw_payload: { payment_signal: false, internal_actions: { ready_to_schedule: false } } }),
  ]);
  const result = await metrics(db);
  assert.equal(result.conversations, 4);
  assert.equal(result.qualified, 2);
});

test('o lead continua qualificado depois que a equipe assume e finaliza', async () => {
  const db = await database([
    event('a', 'x@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'x@s.whatsapp.net', at('13:01:00'), handoff),
    event('a', 'x@s.whatsapp.net', at('13:02:00'), { direction: 'outbound', sender_type: 'agent', service: 'manual_reply', ai_provider: 'human_operator' }),
    event('a', 'x@s.whatsapp.net', at('13:03:00'), { direction: 'outbound', sender_type: 'system', service: 'conversation_closed', stage: 'Finalizado', ai_provider: 'conversation_closed' }),
  ]);
  assert.equal((await metrics(db)).qualified, 1);
});

test('atendido pela IA é a conversa que nunca passou pela equipe; o funil conta resposta da IA e agendamento', async () => {
  const db = await database([
    event('a', 'ia@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'ia@s.whatsapp.net', at('13:00:20')),
    event('a', 'agendou@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'agendou@s.whatsapp.net', at('13:00:10')),
    event('a', 'agendou@s.whatsapp.net', at('14:00:00'), { direction: 'outbound', sender_type: 'system', service: 'appointment_request_confirmed', stage: 'Agendamento confirmado', ai_provider: 'operator_confirmation' }),
    event('a', 'humano@s.whatsapp.net', at('13:00:00')),
    event('a', 'humano@s.whatsapp.net', at('13:05:00'), { direction: 'outbound', sender_type: 'agent', service: 'manual_reply', ai_provider: 'human_operator' }),
  ]);
  const result = await metrics(db);
  assert.equal(result.conversations, 3);
  assert.equal(result.ai_handled, 2);
  assert.equal(result.ai_replied, 2);
  assert.equal(result.scheduled, 1);
  assert.equal(result.qualified, 1);
});

test('tempo da 1ª resposta: da primeira mensagem da cliente até a primeira resposta da IA, sem contar follow-up', async () => {
  const db = await database([
    event('a', 'rapida@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'rapida@s.whatsapp.net', at('13:00:20')),
    event('a', 'lenta@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'lenta@s.whatsapp.net', at('13:01:00')),
    // Só a equipe respondeu e depois saiu o follow-up automático: não é resposta da IA.
    event('a', 'semia@s.whatsapp.net', at('13:00:00')),
    aiReply('a', 'semia@s.whatsapp.net', at('16:00:00'), { service: 'follow_up', stage: 'Follow-up 3h', ai_provider: 'gemini_follow_up' }),
  ]);
  const result = await metrics(db);
  assert.equal(result.first_response_avg_seconds, 40);
  assert.equal(result.first_response_samples, 2);
});

test('números comerciais e eventos internos do quadro ficam fora', async () => {
  const db = await database([
    event('a', 'cliente@s.whatsapp.net', at('13:00:00')),
    event('a', 'fornecedor@s.whatsapp.net', at('13:00:00')),
    event('a', 'fornecedor@s.whatsapp.net', at('13:00:05'), { direction: 'outbound', sender_type: 'system', service: 'non_customer', stage: 'Número comercial', ai_provider: 'non_customer_suppression' }),
    // Telefone fixo (DDD 21, 2683-2762).
    event('a', '552126832762@s.whatsapp.net', at('13:00:00')),
    // Card movido no quadro antes da primeira mensagem não muda o início da conversa.
    event('a', 'movido@s.whatsapp.net', at('10:00:00', '2026-12-01'), { direction: 'internal', sender_type: 'agent', service: 'kanban_move', ai_provider: 'kanban_action' }),
    event('a', 'movido@s.whatsapp.net', at('13:00:00')),
  ]);
  const result = await metrics(db, { since: at('03:00:00') });
  assert.equal(result.conversations, 2);
});

test('o período conta as conversas que começaram nele; sem início, conta desde sempre', async () => {
  const db = await database([
    event('a', 'antiga@s.whatsapp.net', at('13:00:00', '2026-11-20')),
    event('a', 'antiga@s.whatsapp.net', at('13:00:00')),
    event('a', 'nova@s.whatsapp.net', at('13:00:00')),
  ]);
  assert.equal((await metrics(db, { since: at('03:00:00') })).conversations, 1);
  const always = await metrics(db);
  assert.equal(always.conversations, 2);
  assert.equal(Date.parse(always.first_started_at), Date.parse(at('13:00:00', '2026-11-20')));
});

test('horas e dias seguem o fuso da empresa', async () => {
  const db = await database([
    event('a', 'manha@s.whatsapp.net', at('13:10:00')),
    event('a', 'noite@s.whatsapp.net', at('01:30:00', '2026-12-15')),
  ]);
  const daily = await metrics(db);
  assert.equal(daily.hours[10], 1);
  assert.equal(daily.hours[22], 1);
  assert.deepEqual(daily.series.map((item) => [item.bucket, item.conversations]), [['2026-12-14', 2]]);
  const hourly = await metrics(db, { bucket: 'hour' });
  assert.deepEqual(hourly.series.map((item) => item.bucket), ['2026-12-14T10', '2026-12-14T22']);
  // Fuso que o banco não conhece (vem do navegador) não derruba o painel: vale o de São Paulo.
  for (const timeZone of ['Fuso/Inexistente', '', null]) {
    assert.deepEqual(await metrics(db, { timeZone }), daily, String(timeZone));
  }
});

test('sem conversas no período, devolve zeros', async () => {
  const db = await database([event('a', 'antiga@s.whatsapp.net', at('13:00:00', '2026-11-01'))]);
  const result = await metrics(db, { since: at('03:00:00') });
  assert.equal(result.conversations, 0);
  assert.equal(result.qualified, 0);
  assert.equal(result.first_response_avg_seconds, null);
  assert.deepEqual(result.series, []);
  assert.deepEqual(result.hours, Array(24).fill(0));
});

test('só membro ativo da empresa lê os números dela', async () => {
  const db = await database([
    event('a', 'minha@s.whatsapp.net', at('13:00:00')),
    event('b', 'outra@s.whatsapp.net', at('13:00:00')),
    // Evento com o slug da empresa, mas gravado com o tenant_id de outra: não entra.
    { ...event('a', 'intrusa@s.whatsapp.net', at('13:00:00')), tenant_id: TENANT_B },
  ]);
  assert.equal((await metrics(db, { tenant: 'a' })).conversations, 1);
  // Membro inativo em "b" e sem vínculo com "c".
  for (const tenant of ['b', 'c']) {
    await assert.rejects(() => metrics(db, { tenant }), (error) => error.code === '42501');
  }
  await db.exec("set request.jwt.sub = '';");
  await assert.rejects(() => metrics(db, { tenant: 'a' }), (error) => error.code === '42501');
});
