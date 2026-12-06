// Mensagens automáticas de agendamento (pós-atendimento e lembrete), migração pendente de 05/12/2026.
// Contrato: o prazo sai do próprio agendamento a cada rodada; a tabela appointment_message_jobs é o livro de envios
// (um envio por agendamento, tipo e horário); só o service_role reserva, confere e encerra; cada tenant liga a sua.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const root = path.join(__dirname, '..');
const MIGRATION = 'supabase/migrations_pending_review/20261205150000_appointment_messages.sql';
const ROLLBACK = 'supabase/migrations_pending_review/20261205150000_appointment_messages_rollback.sql';
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

const tenantA = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const tenantB = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
const chatA = '5521988887777@s.whatsapp.net';
const chatB = '5521977776666@s.whatsapp.net';
const NO_QUIET = { start: '00:00', end: '00:00' };
// Sem texto pronto: a configuração traz objetivo e fatos, e o Gemini escreve.
const AFTERCARE = { enabled: true, objective: 'Perguntar como ficou o bronze e lembrar os cuidados.',
  facts: ['Evitar banho quente por 2 dias.'], max_chars: 500, questions: 1 };

async function setup({ settingsA = { follow_up_quiet_hours: NO_QUIET, appointment_messages: { aftercare: AFTERCARE } }, settingsB = { follow_up_quiet_hours: NO_QUIET } } = {}) {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.role() returns text language sql as $$select coalesce(nullif(current_setting('test.role',true),''),'service_role')$$;
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;
    grant usage on schema auth to anon, authenticated, service_role;
    create table tenants(id uuid primary key, slug text, status text, deleted_at timestamptz);
    create table tenant_settings(tenant_id uuid primary key references tenants(id), timezone text, settings jsonb default '{}', updated_at timestamptz);
    create table appointments(id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id), title text not null,
      starts_at timestamptz not null, ends_at timestamptz, status text default 'scheduled', metadata jsonb default '{}',
      channel_type text default 'manual', external_conversation_id text, contact_name text,
      created_at timestamptz default now(), updated_at timestamptz default now());
    create table channel_events(id uuid primary key default gen_random_uuid(), tenant_id uuid);
    create function broadcast_contact_key(p_external text) returns text language sql immutable as
      $$ select nullif(lower(regexp_replace(trim(coalesce(p_external, '')), '@(s\\.whatsapp\\.net|c\\.us)$', '')), '') $$;
    create table broadcast_opt_outs(tenant_id uuid, channel_type text, contact_key text, unique (tenant_id, channel_type, contact_key));
    create table ai_agents(id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id),
      provider text default 'gemini', model text, created_at timestamptz default now());
    grant select on appointments to authenticated;
    insert into tenants values ('${tenantA}', 'arte_bronze', 'active', null), ('${tenantB}', 'rharo', 'active', null);`);
  await db.query('insert into tenant_settings(tenant_id, timezone, settings) values ($1, $2, $3), ($4, $2, $5)',
    [tenantA, 'America/Sao_Paulo', settingsA, tenantB, settingsB]);
  await db.exec(read(MIGRATION));
  return db;
}

// starts/ends: minutos relativos a agora (-26 * H = 26 horas atrás). ends null = sem fim gravado.
const H = 60;
// created: minutos relativos a agora em que o agendamento foi criado.
async function appointment(db, { tenant = tenantA, chat = chatA, starts = -26 * H, ends = -25 * H, status = 'completed',
  channel = 'whatsapp', metadata = { services: ['Máquina 360'] }, created = -72 * H } = {}) {
  const { rows } = await db.query(`insert into appointments(tenant_id, title, starts_at, ends_at, status, channel_type,
      external_conversation_id, contact_name, metadata, created_at)
    values ($1, 'Máquina 360', now() + make_interval(mins => $2::int),
      case when $3::int is null then null else now() + make_interval(mins => $3::int) end, $4, $5, $6, 'Maria Souza', $7,
      now() + make_interval(mins => $8::int))
    returning id`, [tenant, starts, ends, status, channel, chat, metadata, created]);
  return rows[0].id;
}
const minutesAgo = minutes => new Date(Date.now() - minutes * 60000).toISOString();
const claim = async db => (await db.query('select * from magia_claim_appointment_messages(20)')).rows;
const check = async (db, job, lease) => (await db.query('select magia_check_appointment_message($1, $2) as value', [job, lease])).rows[0].value;
const finish = async (db, job, lease, status, error = null) =>
  (await db.query('select magia_finish_appointment_message($1, $2, $3, null, $4) as value', [job, lease, status, error])).rows[0].value;
const release = async (db, job, lease) => (await db.query('select magia_release_appointment_message($1, $2) as value', [job, lease])).rows[0].value;
const retry = async (db, job, lease, error) =>
  (await db.query('select magia_retry_appointment_message($1, $2, $3) as value', [job, lease, error])).rows[0].value;
const jobs = async db => (await db.query('select appointment_id, kind, status, error, attempts from appointment_message_jobs order by created_at')).rows;
const jobsOf = async (db, appointmentId) => (await db.query(`select status, error, attempts from appointment_message_jobs
  where appointment_id = $1 order by created_at, status`, [appointmentId])).rows.map(row => [row.status, row.error, row.attempts]);
// Antecipa a nova tentativa, como se a espera já tivesse passado.
const retryNow = (db, jobId) => db.query("update appointment_message_jobs set retry_at = now() - interval '1 second' where id = $1", [jobId]);

test('pós-atendimento: agendamento com "Compareceu" sai uma vez, 24 horas depois do fim, com os dados para a mensagem', async () => {
  const db = await setup();
  try {
    await appointment(db, { starts: -26 * H, ends: -24 * H + 5 }); // faltam 5 minutos para as 24h
    const id = await appointment(db, { chat: '5521966665555@s.whatsapp.net', starts: -26 * H, ends: -24 * H - 5 });
    const first = await claim(db);
    assert.equal(first.length, 1);
    assert.equal(first[0].appointment_id, id);
    assert.equal(first[0].kind, 'aftercare');
    assert.equal(first[0].tenant_id, tenantA);
    assert.equal(first[0].tenant_slug, 'arte_bronze');
    assert.equal(first[0].external_conversation_id, '5521966665555@s.whatsapp.net');
    assert.equal(first[0].contact_name, 'Maria Souza');
    assert.deepEqual(first[0].message_context, { objective: AFTERCARE.objective, facts: AFTERCARE.facts, max_chars: 500, questions: 1,
      voice: null, ai_model: null, gemini_daily_limit: null, attempt: 1 });
    assert.equal(first[0].timezone, 'America/Sao_Paulo');
    assert.deepEqual(first[0].services, ['Máquina 360']);
    assert.ok(first[0].lease_token);
    assert.deepEqual(await claim(db), [], 'a segunda rodada não reserva de novo');
    assert.deepEqual((await jobs(db)).map(row => row.status), ['processing']);
  } finally { await db.close(); }
});

test('pós-atendimento: só "Compareceu" ou concluído conta; falta, cancelado e aprovado sem desfecho não saem', async () => {
  const db = await setup();
  try {
    for (const status of ['no_show', 'cancelled', 'confirmed', 'scheduled', 'pending_confirmation']) await appointment(db, { status });
    const done = await appointment(db, { status: 'done' });
    assert.deepEqual((await claim(db)).map(row => row.appointment_id), [done]);
  } finally { await db.close(); }
});

test('pós-atendimento: conta do fim do atendimento, ou do início quando não há fim, e não sai depois da janela', async () => {
  const db = await setup();
  try {
    await appointment(db, { starts: -26 * H, ends: -23 * H }); // começou há 26h, mas terminou há 23h
    const noEnd = await appointment(db, { starts: -24 * H - 10, ends: null });
    await appointment(db, { starts: -37 * H, ends: -36 * H - 1 }); // passou das 12h de janela
    const lastMinute = await appointment(db, { starts: -37 * H, ends: -36 * H + 1 }); // último minuto da janela
    const badEnd = await appointment(db, { starts: -24 * H - 30, ends: -25 * H }); // fim antes do início: vale o início
    assert.deepEqual((await claim(db)).map(row => row.appointment_id).sort(), [noEnd, lastMinute, badEnd].sort());
  } finally { await db.close(); }
});

test('pós-atendimento: o prazo e a janela vêm da configuração do tenant', async () => {
  const db = await setup({ settingsA: { follow_up_quiet_hours: NO_QUIET,
    appointment_messages: { aftercare: { ...AFTERCARE, delay_minutes: 120, send_window_minutes: 60 } } } });
  try {
    const due = await appointment(db, { starts: -3 * H, ends: -2 * H - 10 });
    await appointment(db, { starts: -5 * H, ends: -4 * H }); // 2h + 1h de janela já passaram
    await appointment(db, { starts: -2 * H, ends: -1 * H }); // ainda não deu 2h
    assert.deepEqual((await claim(db)).map(row => row.appointment_id), [due]);
  } finally { await db.close(); }
});

test('pós-atendimento: sem WhatsApp, desligado ou de outro tenant não sai (isolamento)', async () => {
  const db = await setup({ settingsB: { follow_up_quiet_hours: NO_QUIET, appointment_messages: { aftercare: { ...AFTERCARE, enabled: false } } } });
  try {
    await appointment(db, { channel: 'manual' });
    await appointment(db, { chat: '' });
    await appointment(db, { tenant: tenantB, chat: chatB });
    assert.deepEqual(await claim(db), []);
    assert.deepEqual(await jobs(db), []);
  } finally { await db.close(); }
});

test('pós-atendimento: quem pediu para não receber divulgação não recebe o convite de manutenção', async () => {
  const db = await setup();
  try {
    await appointment(db);
    await db.query("insert into broadcast_opt_outs values ($1, 'whatsapp', '5521988887777')", [tenantA]);
    assert.deepEqual(await claim(db), []);
    await db.query('delete from broadcast_opt_outs');
    await db.query("insert into broadcast_opt_outs values ($1, 'whatsapp', '5521988887777')", [tenantB]);
    assert.equal((await claim(db)).length, 1, 'o bloqueio de outro tenant não vale aqui');
  } finally { await db.close(); }
});

const REMINDER = { enabled: true, objective: 'Confirmar a presença, com o dia, a hora e o serviço.', facts: ['Vir de banho tomado.'] };
const reminderOnly = { settingsA: { follow_up_quiet_hours: NO_QUIET, appointment_messages: { reminder: REMINDER } } };
const confirmed = (overrides = {}) => ({ status: 'confirmed', ends: null, metadata: { services: ['Máquina 360'], confirmed_at: minutesAgo(72 * H) }, ...overrides });

test('lembrete: agendamento aprovado sai uma vez, entre 24h e 2h antes do horário', async () => {
  const db = await setup(reminderOnly);
  try {
    const due = await appointment(db, confirmed({ starts: 23 * H }));
    await appointment(db, confirmed({ chat: '5521911110001@s.whatsapp.net', starts: 24 * H + 5 })); // ainda falta mais de 24h
    await appointment(db, confirmed({ chat: '5521911110002@s.whatsapp.net', starts: 2 * H - 1 })); // menos de 2h: tarde demais
    const edge = await appointment(db, confirmed({ chat: '5521911110003@s.whatsapp.net', starts: 2 * H + 1 }));
    const first = await claim(db);
    assert.deepEqual(first.map(row => [row.appointment_id, row.kind]).sort(), [[due, 'reminder'], [edge, 'reminder']].sort());
    const context = first.find(row => row.appointment_id === due).message_context;
    assert.equal(context.objective, REMINDER.objective);
    assert.deepEqual(context.facts, REMINDER.facts);
    assert.deepEqual(await claim(db), []);
  } finally { await db.close(); }
});

test('lembrete: só agendamento aprovado; pedido pendente, cancelado, falta e concluído não saem', async () => {
  const db = await setup(reminderOnly);
  try {
    for (const status of ['pending_confirmation', 'cancelled', 'no_show', 'completed', 'pending_payment']) {
      await appointment(db, confirmed({ status, starts: 23 * H }));
    }
    const scheduled = await appointment(db, confirmed({ status: 'scheduled', starts: 23 * H }));
    assert.deepEqual((await claim(db)).map(row => row.appointment_id), [scheduled]);
  } finally { await db.close(); }
});

test('lembrete: aprovado a menos de 24h do horário não recebe lembrete, porque a confirmação acabou de sair', async () => {
  const db = await setup(reminderOnly);
  try {
    await appointment(db, confirmed({ starts: 20 * H, metadata: { confirmed_at: minutesAgo(60) } }));
    await appointment(db, confirmed({ starts: 20 * H, metadata: { confirmed_at: 'não é data' }, created: -10 })); // vale a criação
    await appointment(db, confirmed({ starts: 20 * H, metadata: {}, created: -10 }));
    const old = await appointment(db, confirmed({ starts: 20 * H, metadata: {}, created: -48 * H }));
    assert.deepEqual((await claim(db)).map(row => row.appointment_id), [old]);
  } finally { await db.close(); }
});

test('lembrete: remarcar gera o lembrete do novo horário e a conferência recusa o horário antigo', async () => {
  const db = await setup(reminderOnly);
  try {
    const id = await appointment(db, confirmed({ starts: 23 * H }));
    const [sent] = await claim(db);
    assert.equal(await finish(db, sent.job_id, sent.lease_token, 'sent'), true);
    await db.query("update appointments set starts_at = now() + interval '20 hours' where id = $1", [id]);
    const [moved] = await claim(db);
    assert.equal(moved.appointment_id, id, 'o novo horário ganha o próprio lembrete');
    await db.query("update appointments set starts_at = now() + interval '21 hours' where id = $1", [id]);
    assert.deepEqual(await check(db, moved.job_id, moved.lease_token), { ok: false, reason: 'rescheduled' });
    await db.query('update appointments set starts_at = $2 where id = $1', [id, moved.slot_at]);
    await db.query("update appointments set status = 'cancelled' where id = $1", [id]);
    assert.deepEqual(await check(db, moved.job_id, moved.lease_token), { ok: false, reason: 'not_eligible' });
  } finally { await db.close(); }
});

test('lembrete: é transacional, então o opt-out de divulgação não o bloqueia; prazos vêm da configuração', async () => {
  const db = await setup({ settingsA: { follow_up_quiet_hours: NO_QUIET,
    appointment_messages: { reminder: { ...REMINDER, lead_minutes: 6 * H, min_lead_minutes: 30 } } } });
  try {
    await db.query("insert into broadcast_opt_outs values ($1, 'whatsapp', '5521988887777')", [tenantA]);
    const due = await appointment(db, confirmed({ starts: 5 * H }));
    await appointment(db, confirmed({ chat: '5521911110004@s.whatsapp.net', starts: 7 * H }));
    await appointment(db, confirmed({ chat: '5521911110005@s.whatsapp.net', starts: 20 }));
    assert.deepEqual((await claim(db)).map(row => row.appointment_id), [due]);
  } finally { await db.close(); }
});

test('pós-atendimento e lembrete são independentes por tipo e por tenant', async () => {
  const db = await setup({ settingsA: { follow_up_quiet_hours: NO_QUIET, appointment_messages: { aftercare: AFTERCARE } },
    settingsB: { follow_up_quiet_hours: NO_QUIET, appointment_messages: { reminder: REMINDER } } });
  try {
    const aftercareA = await appointment(db);
    await appointment(db, confirmed({ starts: 23 * H })); // A não ligou o lembrete
    await appointment(db, { tenant: tenantB, chat: chatB }); // B não ligou o pós-atendimento
    const reminderB = await appointment(db, confirmed({ tenant: tenantB, chat: chatB, starts: 23 * H }));
    const rows = await claim(db);
    assert.deepEqual(rows.map(row => [row.appointment_id, row.kind, row.tenant_slug]).sort(),
      [[aftercareA, 'aftercare', 'arte_bronze'], [reminderB, 'reminder', 'rharo']].sort());
  } finally { await db.close(); }
});

test('contexto do Gemini: a voz vem da configuração ou do tom do tenant; o modelo é o do atendimento do tenant', async () => {
  const db = await setup({
    settingsA: { follow_up_quiet_hours: NO_QUIET, tone: 'Carinhosa', gemini_daily_limit: 80,
      appointment_messages: { voice: 'Thaís, da Arte Bronze, no feminino', aftercare: AFTERCARE } },
    settingsB: { follow_up_quiet_hours: NO_QUIET, tone: 'Formal', ai_model: 'gemini-3-flash',
      appointment_messages: { aftercare: { ...AFTERCARE, facts: 'não é lista' } } } });
  try {
    // Mesma regra do motor do salão: settings.ai_model, senão o primeiro agente Gemini do tenant.
    await db.query(`insert into ai_agents(tenant_id, provider, model, created_at) values
      ($1, 'openai', 'gpt-x', now() - interval '3 days'), ($1, 'gemini', 'gemini-2.5-flash', now() - interval '2 days'),
      ($1, 'gemini', 'gemini-mais-novo', now() - interval '1 day'), ($2, 'gemini', 'gemini-2.5-flash-lite', now() - interval '2 days')`,
    [tenantA, tenantB]);
    await appointment(db);
    await appointment(db, { tenant: tenantB, chat: chatB });
    const byTenant = Object.fromEntries((await claim(db)).map(row => [row.tenant_slug, row.message_context]));
    assert.deepEqual(byTenant.arte_bronze, { objective: AFTERCARE.objective, facts: AFTERCARE.facts, max_chars: 500, questions: 1,
      voice: 'Thaís, da Arte Bronze, no feminino', ai_model: 'gemini-2.5-flash', gemini_daily_limit: 80, attempt: 1 });
    assert.deepEqual(byTenant.rharo, { objective: AFTERCARE.objective, facts: [], max_chars: 500, questions: 1,
      voice: 'Formal', ai_model: 'gemini-3-flash', gemini_daily_limit: null, attempt: 1 });
  } finally { await db.close(); }
});

test('nova tentativa: espera de 10, 20, 40 e 80 minutos, na mesma linha; a quinta falha encerra com o motivo', async () => {
  const db = await setup();
  try {
    await appointment(db);
    let [job] = await claim(db);
    assert.deepEqual(await retry(db, job.job_id, '00000000-0000-0000-0000-000000000000', 'x'), { ok: false, reason: 'lease_lost' });
    const waits = [];
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      assert.equal(job.message_context.attempt, attempt);
      const before = Date.now();
      const result = await retry(db, job.job_id, job.lease_token, 'gemini:http_503');
      assert.equal(result.ok, true);
      assert.equal(result.status, 'retry');
      waits.push(Math.round((Date.parse(result.retry_at) - before) / 60000));
      assert.deepEqual(await jobsOf(db, job.appointment_id), [['retry', 'gemini:http_503', attempt]]);
      assert.deepEqual(await claim(db), [], 'antes da espera, nada sai e nenhuma linha nova é criada');
      assert.equal(await finish(db, job.job_id, job.lease_token, 'sent'), false, 'o lease antigo não vale mais');
      await retryNow(db, job.job_id);
      const [next] = await claim(db);
      assert.equal(next.job_id, job.job_id);
      assert.notEqual(next.lease_token, job.lease_token);
      job = next;
    }
    assert.deepEqual(waits, [10, 20, 40, 80]);
    assert.deepEqual(await retry(db, job.job_id, job.lease_token, 'audit:money'), { ok: true, status: 'failed' });
    assert.deepEqual(await jobsOf(db, job.appointment_id), [['failed', 'attempts_exhausted:audit:money', 5]]);
    assert.deepEqual(await claim(db), []);
  } finally { await db.close(); }
});

test('nova tentativa: a reserva reavalia cada linha contra o agendamento atual', async () => {
  const now = new Date();
  const hhmm = date => date.toISOString().slice(11, 16);
  const db = await setup({ settingsB: { follow_up_quiet_hours: NO_QUIET, appointment_messages: { aftercare: AFTERCARE } } });
  try {
    const expired = await appointment(db, { starts: -37 * H, ends: -36 * H + 2 }); // perto do fim da janela
    const noShow = await appointment(db, { chat: '5521900000001@s.whatsapp.net' });
    const moved = await appointment(db, { chat: '5521900000002@s.whatsapp.net' });
    const waiting = await appointment(db, { chat: '5521900000003@s.whatsapp.net' });
    const quiet = await appointment(db, { tenant: tenantB, chat: chatB });
    const claimed = await claim(db);
    assert.equal(claimed.length, 5);
    for (const job of claimed) assert.equal((await retry(db, job.job_id, job.lease_token, 'gemini:finish_SAFETY')).status, 'retry');

    await db.query("update appointments set ends_at = now() - interval '36 hours 1 minute' where id = $1", [expired]);
    await db.query("update appointments set status = 'no_show' where id = $1", [noShow]);
    await db.query("update appointments set starts_at = starts_at + interval '30 minutes' where id = $1", [moved]);
    await db.query("update tenant_settings set timezone = 'UTC', settings = settings || $2::jsonb where tenant_id = $1",
      [tenantB, { follow_up_quiet_hours: { start: hhmm(new Date(now.getTime() - 3600000)), end: hhmm(new Date(now.getTime() + 3600000)) } }]);
    await db.query("update appointment_message_jobs set retry_at = now() - interval '1 second' where appointment_id <> $1", [waiting]);

    const again = await claim(db);
    assert.deepEqual(again.map(row => [row.appointment_id, row.message_context.attempt]), [[moved, 1]],
      'só o horário novo da remarcada sai, como envio novo');
    assert.deepEqual(await jobsOf(db, expired), [['failed', 'window_expired:gemini:finish_SAFETY', 1]]);
    assert.deepEqual(await jobsOf(db, noShow), [['cancelled', 'not_eligible', 1]]);
    assert.deepEqual(await jobsOf(db, moved), [['cancelled', 'rescheduled', 1], ['processing', null, 1]]);
    assert.deepEqual(await jobsOf(db, waiting), [['retry', 'gemini:finish_SAFETY', 1]], 'a espera ainda não passou');
    assert.deepEqual(await jobsOf(db, quiet), [['retry', 'gemini:finish_SAFETY', 1]], 'o silêncio segura a nova tentativa');

    await db.query("update tenant_settings set settings = jsonb_set(settings, '{appointment_messages,aftercare,enabled}', 'false') where tenant_id = $1", [tenantA]);
    assert.deepEqual(await claim(db), []);
    assert.deepEqual(await jobsOf(db, waiting), [['cancelled', 'disabled', 1]], 'desligar encerra as novas tentativas');
  } finally { await db.close(); }
});

test('nova tentativa do lembrete: passado o limite antes do horário, a conferência recusa e a linha falha com o motivo', async () => {
  const db = await setup(reminderOnly);
  try {
    const id = await appointment(db, confirmed({ starts: 23 * H }));
    const [job] = await claim(db);
    await db.query("update tenant_settings set settings = jsonb_set(settings, '{appointment_messages,reminder,min_lead_minutes}', '1400') where tenant_id = $1", [tenantA]);
    assert.deepEqual(await check(db, job.job_id, job.lease_token), { ok: false, reason: 'expired' });
    await retry(db, job.job_id, job.lease_token, 'audit:unknown_number:24');
    await retryNow(db, job.job_id);
    assert.deepEqual(await claim(db), []);
    assert.deepEqual(await jobsOf(db, id), [['failed', 'window_expired:audit:unknown_number:24', 1]]);
  } finally { await db.close(); }
});

test('liberar uma nova tentativa a devolve à espera sem perder a contagem nem o motivo', async () => {
  const db = await setup();
  try {
    await appointment(db);
    const [first] = await claim(db);
    await retry(db, first.job_id, first.lease_token, 'gemini:http_429');
    await retryNow(db, first.job_id);
    const [second] = await claim(db);
    assert.equal(second.message_context.attempt, 2);
    assert.equal(await release(db, second.job_id, second.lease_token), true);
    assert.deepEqual(await jobsOf(db, first.appointment_id), [['retry', 'gemini:http_429', 1]]);
    const [again] = await claim(db);
    assert.equal(again.job_id, first.job_id);
    assert.equal(again.message_context.attempt, 2);
  } finally { await db.close(); }
});

test('horário de silêncio: padrão 21h-6h no fuso do tenant, configurável, início igual ao fim desliga', async () => {
  const db = await setup();
  try {
    const quiet = async (settings, tz, at) => (await db.query('select magia_quiet_hours_active($1, $2, $3) as value', [settings, tz, at])).rows[0].value;
    assert.equal(await quiet({}, 'America/Sao_Paulo', '2026-12-05T23:30:00Z'), false); // 20:30 em São Paulo
    assert.equal(await quiet({}, 'America/Sao_Paulo', '2026-12-06T00:30:00Z'), true); // 21:30
    assert.equal(await quiet({}, 'America/Sao_Paulo', '2026-12-06T08:59:00Z'), true); // 05:59
    assert.equal(await quiet({}, 'America/Sao_Paulo', '2026-12-06T09:00:00Z'), false); // 06:00
    assert.equal(await quiet({}, null, '2026-12-06T00:30:00Z'), true, 'sem fuso vale São Paulo');
    assert.equal(await quiet({}, 'Fuso/Invalido', '2026-12-06T00:30:00Z'), true, 'fuso inválido vale São Paulo');
    assert.equal(await quiet({ follow_up_quiet_hours: { start: '13:00', end: '14:00' } }, 'UTC', '2026-12-05T13:30:00Z'), true);
    assert.equal(await quiet({ follow_up_quiet_hours: { start: '13:00', end: '14:00' } }, 'UTC', '2026-12-05T14:00:00Z'), false);
    assert.equal(await quiet({ follow_up_quiet_hours: { start: '25:00', end: '14:00' } }, 'UTC', '2026-12-06T00:30:00Z'), true,
      'horário inválido volta ao padrão 21h-6h');
    assert.equal(await quiet({ follow_up_quiet_hours: { start: '10:00', end: '10:00' } }, 'UTC', '2026-12-06T00:30:00Z'), false);
  } finally { await db.close(); }
});

test('horário de silêncio: a reserva não pega nada dentro da janela', async () => {
  const now = new Date();
  const hhmm = date => date.toISOString().slice(11, 16);
  const window = { start: hhmm(new Date(now.getTime() - 3600000)), end: hhmm(new Date(now.getTime() + 3600000)) };
  const db = await setup({ settingsA: { follow_up_quiet_hours: window, appointment_messages: { aftercare: AFTERCARE } } });
  try {
    await db.query("update tenant_settings set timezone = 'UTC' where tenant_id = $1", [tenantA]);
    await appointment(db);
    assert.deepEqual(await claim(db), []);
    assert.deepEqual(await jobs(db), []);
  } finally { await db.close(); }
});

test('conferência antes do envio: desfecho trocado, remarcação, silêncio e lease errado impedem o envio', async () => {
  const db = await setup();
  try {
    const id = await appointment(db);
    const [job] = await claim(db);
    assert.deepEqual(await check(db, job.job_id, job.lease_token), { ok: true });
    assert.deepEqual(await check(db, job.job_id, '00000000-0000-0000-0000-000000000000'), { ok: false, reason: 'lease_lost' });
    await db.query("update appointments set status = 'no_show' where id = $1", [id]);
    assert.deepEqual(await check(db, job.job_id, job.lease_token), { ok: false, reason: 'not_eligible' });
    await db.query("update appointments set status = 'completed', starts_at = starts_at - interval '1 hour' where id = $1", [id]);
    assert.deepEqual(await check(db, job.job_id, job.lease_token), { ok: false, reason: 'rescheduled' });
    await db.query("update appointments set starts_at = $2 where id = $1", [id, job.slot_at]);
    await db.query("update tenant_settings set settings = jsonb_set(settings, '{appointment_messages,aftercare,enabled}', 'false') where tenant_id = $1", [tenantA]);
    assert.deepEqual(await check(db, job.job_id, job.lease_token), { ok: false, reason: 'disabled' });
    await db.query("update tenant_settings set timezone = 'UTC', settings = jsonb_set(settings, '{appointment_messages,aftercare,enabled}', 'true') || $2::jsonb where tenant_id = $1",
      [tenantA, { follow_up_quiet_hours: { start: '00:00', end: '23:59' } }]);
    const quietNow = await check(db, job.job_id, job.lease_token);
    const minute = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
    assert.deepEqual(quietNow, minute < 1439 ? { ok: false, reason: 'quiet_hours' } : { ok: true });
  } finally { await db.close(); }
});

test('fim do envio: só com o lease certo; liberar devolve à fila; lease vencido vira incerto e nunca reenvia', async () => {
  const db = await setup();
  try {
    await appointment(db);
    let [job] = await claim(db);
    assert.equal(await release(db, job.job_id, '00000000-0000-0000-0000-000000000000'), false);
    assert.equal(await release(db, job.job_id, job.lease_token), true);
    assert.deepEqual(await jobs(db), []);
    [job] = await claim(db);
    assert.ok(job, 'liberado, volta a ser reservado');
    await assert.rejects(finish(db, job.job_id, job.lease_token, 'processing'), /APPOINTMENT_MESSAGE_FINISH_DENIED/);
    assert.equal(await finish(db, job.job_id, job.lease_token, 'sent'), true);
    assert.equal(await finish(db, job.job_id, job.lease_token, 'failed', 'x'), false, 'já encerrado');
    assert.deepEqual((await jobs(db)).map(row => row.status), ['sent']);

    const other = await appointment(db, { chat: '5521966665555@s.whatsapp.net' });
    const [stuck] = await claim(db);
    assert.equal(stuck.appointment_id, other);
    await db.query("update appointment_message_jobs set locked_until = now() - interval '1 second' where appointment_id = $1", [other]);
    assert.deepEqual(await claim(db), []);
    assert.deepEqual((await jobs(db)).map(row => [row.status, row.error]), [['sent', ''], ['uncertain', 'lease_expired']]);
  } finally { await db.close(); }
});

test('acesso: só o service_role reserva, confere e encerra; a tabela é fechada para o painel', async () => {
  const db = await setup();
  try {
    await appointment(db);
    const [job] = await claim(db);
    await db.exec("set test.role = 'authenticated'");
    await assert.rejects(claim(db), /APPOINTMENT_MESSAGE_ACCESS_DENIED/);
    await assert.rejects(check(db, job.job_id, job.lease_token), /APPOINTMENT_MESSAGE_ACCESS_DENIED/);
    await assert.rejects(finish(db, job.job_id, job.lease_token, 'sent'), /APPOINTMENT_MESSAGE_ACCESS_DENIED/);
    await assert.rejects(release(db, job.job_id, job.lease_token), /APPOINTMENT_MESSAGE_ACCESS_DENIED/);
    await assert.rejects(retry(db, job.job_id, job.lease_token, 'x'), /APPOINTMENT_MESSAGE_ACCESS_DENIED/);
    await db.exec("reset test.role; set role authenticated");
    await assert.rejects(db.query('select * from appointment_message_jobs'), /permission denied/);
    await assert.rejects(db.query('select magia_claim_appointment_messages(1)'), /permission denied/);
  } finally { await db.close(); }
});

test('migração reaplicável e rollback remove tudo', async () => {
  const db = await setup();
  try {
    await db.exec(read(MIGRATION));
    await appointment(db);
    assert.equal((await claim(db)).length, 1);
    await db.exec(read(ROLLBACK));
    const { rows } = await db.query(`select to_regclass('public.appointment_message_jobs') as jobs,
      (select count(*)::int from pg_proc where proname like 'magia\\_%appointment\\_message%' or proname = 'magia_quiet_hours_active') as functions`);
    assert.deepEqual(rows[0], { jobs: null, functions: 0 });
    await db.exec(read(ROLLBACK));
  } finally { await db.close(); }
});
