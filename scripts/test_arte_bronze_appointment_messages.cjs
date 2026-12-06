// Arte Bronze: configuração das mensagens automáticas de agendamento (clients/arte_bronze/08_mensagens_agendamento.sql).
// Ponta a ponta local: a configuração aplicada no PGlite, a migração pendente e o despachante n8n de verdade, com o
// HTTP trocado por chamadas ao banco local, um Gemini falso e um Evolution falso. Nada sai para a rede.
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
const MODEL = 'gemini-3.6-flash';

// Catálogo da Arte Bronze em produção em 06/12/2026 (Black): external_id, nome e se está ativo. O 04 desativa a
// manutenção da Máquina 360 em 11/12.
const CATALOG = [
  ['clareamento_pelos', 'Clareamento dos pelos'], ['combo_chora_boy_360', 'Combo Chora Boy 360'],
  ['combo_chora_boy_express', 'Combo Chora Boy Express'], ['intensificacao', 'Intensificação'], ['manutencao', 'Manutenção Máquina Express'],
  ['manutencao_combo_chora_boy_360', 'Manutenção Combo Chora Boy 360'], ['manutencao_combo_chora_boy_express', 'Manutenção Combo Chora Boy Express'],
  ['manutencao_maquina_360', 'Manutenção Máquina 360'], ['maquina_360', 'Máquina 360'], ['maquina_express', 'Máquina Express'],
  ['promocao_amigas_combo_chora_boy_express', 'Promoção das amigas: Combo Chora Boy Express'],
  ['promocao_amigas_maquina_express', 'Promoção das amigas: Máquina Express'],
];
const factText = fact => typeof fact === 'string' ? fact : fact.text;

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
    create table ai_agents(id uuid primary key default gen_random_uuid(), tenant_id uuid not null references tenants(id),
      provider text default 'gemini', model text, created_at timestamptz default now());
    create table tenant_service_catalog(id uuid primary key default gen_random_uuid(), tenant_id uuid references tenants(id),
      external_id text, name text, active boolean default true);
    insert into tenants values ('${tenant}', 'arte_bronze', 'active', null);
    insert into ai_agents(tenant_id, provider, model) values ('${tenant}', 'gemini', '${MODEL}');`);
  for (const [externalId, name] of CATALOG) {
    await db.query('insert into tenant_service_catalog(tenant_id, external_id, name) values ($1, $2, $3)', [tenant, externalId, name]);
  }
  // Silêncio desligado só no teste, para não depender da hora em que a suíte roda.
  await db.query("insert into tenant_settings(tenant_id, timezone, settings) values ($1, 'America/Sao_Paulo', $2)",
    [tenant, { appointment_outcome_tracking: outcomeTracking, follow_up_quiet_hours: { start: '00:00', end: '00:00' }, ai_enabled: false }]);
  await db.exec(read('supabase/migrations_pending_review/20261205150000_appointment_messages.sql'));
  return db;
}
const settings = async db => (await db.query('select settings from tenant_settings where tenant_id = $1', [tenant])).rows[0].settings;
const enableBoth = db => db.query(`update tenant_settings set settings = jsonb_set(jsonb_set(settings,
  '{appointment_messages,aftercare,enabled}', 'true'), '{appointment_messages,reminder,enabled}', 'true') where tenant_id = $1`, [tenant]);
async function dueAppointments(db) {
  await db.query(`insert into appointments(tenant_id, title, starts_at, ends_at, status, channel_type, external_conversation_id, contact_name, metadata, created_at)
    values ($1, 'Máquina 360', now() - interval '26 hours', now() - interval '25 hours', 'completed', 'whatsapp', $2, 'Ana Paula Lima', $3, now() - interval '5 days'),
           ($1, 'Máquina Express', now() + interval '23 hours', now() + interval '24 hours', 'confirmed', 'whatsapp', '5521977776666@s.whatsapp.net', 'Bia', $4, now() - interval '5 days')`,
    [tenant, chat, { services: ['Máquina 360'] }, { services: ['Máquina Express'] }]);
}

// Gemini falso: escreve a partir do contexto que recebeu, como o de verdade, sem dia relativo (a hora da suíte varia).
function fakeWriter(input) {
  const name = input.customer_first_name;
  if (input.kind === 'aftercare') {
    // Como o de verdade, só convida para a manutenção quando recebe o fato dela.
    const maintenance = input.facts.some(fact => /^Manutenção:/.test(fact))
      ? ' A manutenção é de 3 a 15 dias depois da sessão: é só me chamar por aqui 🤎' : ' 🤎';
    return 'Oi, ' + name + '! Como ficou seu bronze, minha maravilhosa? ☀️ Para ele durar mais, passe hidratante gelado ou pós-sol, '
      + 'use protetor solar se estiver muito calor e evite banho quente nos 2 primeiros dias.' + maintenance + ' Beijos, Thaís';
  }
  return 'Oi, ' + name + '! Passando para lembrar do seu horário de ' + input.appointment.services[0] + ', às ' + input.appointment.time
    + '. Posso confirmar sua presença, linda? Venha de banho tomado, sem óleo e sem hidratante no corpo, e traga óculos de sol, '
    + 'protetor solar para o rosto, sabonete e toalha ✨ Beijos, Thaís';
}

// O despachante de verdade, com o HTTP ligado ao PGlite (RPCs), a um Gemini falso e a um Evolution falso.
async function dispatch(db, { writer = fakeWriter } = {}) {
  const sends = [], prompts = [];
  const call = async (sql, args) => (await db.query(sql, args)).rows;
  const request = async ({ url, method, body }) => {
    const u = new URL(url), name = u.pathname.split('/').at(-1);
    if (name === 'magia_claim_appointment_messages') return call('select * from magia_claim_appointment_messages($1)', [body.p_limit]);
    if (name === 'magia_check_appointment_message') return (await call('select magia_check_appointment_message($1, $2) as v', [body.p_job, body.p_lease]))[0].v;
    if (name === 'magia_finish_appointment_message') {
      return (await call('select magia_finish_appointment_message($1, $2, $3, $4, $5) as v', [body.p_job, body.p_lease, body.p_status, body.p_event, body.p_error]))[0].v;
    }
    if (name === 'magia_retry_appointment_message') return (await call('select magia_retry_appointment_message($1, $2, $3) as v', [body.p_job, body.p_lease, body.p_error]))[0].v;
    if (name === 'magia_release_appointment_message') return (await call('select magia_release_appointment_message($1, $2) as v', [body.p_job, body.p_lease]))[0].v;
    if (name === 'magia_gemini_reserve') return { allowed: true };
    if (name === 'channels') return [{ external_id: 'testes_arte_bronze', config: {} }];
    if (name === 'tenant_service_catalog' && method === 'GET') {
      const tenantId = (u.searchParams.get('tenant_id') || '').replace(/^eq\./, '');
      return call('select external_id, name, active from tenant_service_catalog where tenant_id = $1', [tenantId]);
    }
    if (name === 'channel_events' && method === 'GET') return [{ stage: 'Agendamento confirmado' }];
    if (name === 'channel_events' && method === 'POST') return call('insert into channel_events(id, tenant_id) values ($1, $2) returning id', [randomUUID(), body.tenant_id]);
    if (u.hostname === 'generativelanguage.googleapis.com') {
      const input = JSON.parse(body.contents[0].parts[0].text);
      prompts.push({ url, input });
      return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ message: writer(input) }) }] } }], usageMetadata: {} };
    }
    if (u.hostname === 'evo.test') { sends.push(body); return { key: { id: 'wamid-' + sends.length } }; }
    throw new Error('Unexpected ' + method + ' ' + url);
  };
  const result = await new AsyncFunction('$env', dispatcher).call({ helpers: { httpRequest: request } }, {
    SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'fake', EVOLUTION_API_URL_ARTE_BRONZE: 'https://evo.test',
    EVOLUTION_API_KEY_ARTE_BRONZE: 'fake', EVOLUTION_INSTANCE_ARTE_BRONZE: 'testes_arte_bronze', GEMINI_API_KEY: 'fake-gemini' });
  return { result: result.map(item => item.json), sends, prompts };
}

test('Arte Bronze: as duas mensagens nascem desligadas; nada sai e o Gemini não é chamado', async () => {
  const db = await setup();
  try {
    await db.exec(read(CONFIG));
    const messages = (await settings(db)).appointment_messages;
    assert.equal(messages.aftercare.enabled, false);
    assert.equal(messages.reminder.enabled, false);
    await dueAppointments(db);
    const { result, sends, prompts } = await dispatch(db);
    assert.deepEqual(result, []);
    assert.deepEqual(sends, []);
    assert.deepEqual(prompts, []);
  } finally { await db.close(); }
});

test('Arte Bronze: sem texto pronto; voz da Thaís, objetivo na ordem pedida e fatos do prompt v2.3, sem valor em reais', async () => {
  const db = await setup();
  try {
    await db.exec(read(CONFIG));
    const messages = (await settings(db)).appointment_messages;
    for (const kind of ['aftercare', 'reminder']) {
      assert.equal(messages[kind].template, undefined, 'nenhuma frase fixa');
      assert.ok(messages[kind].max_chars <= 600, 'mensagem curta');
    }
    // O pós-atendimento tem de trazer a pergunta de feedback, e só ela; o lembrete pode pedir a confirmação sem "?".
    assert.equal(messages.aftercare.questions, 1);
    assert.equal(messages.reminder.questions, undefined);
    assert.match(messages.voice, /Thaís/);
    assert.match(messages.voice, /feminino/);
    assert.match(messages.voice, /assinando como Thaís/);
    // Ordem do pós-atendimento: como ficou, depois os cuidados, por fim a manutenção.
    const objective = messages.aftercare.objective;
    const order = [/como ficou o bronze/i, /cuidados/i, /manutenção/i].map(pattern => objective.search(pattern));
    assert.ok(order.every(index => index >= 0) && order[0] < order[1] && order[1] < order[2], objective);
    assert.match(objective, /sem pedir nota/);
    const aftercareFacts = messages.aftercare.facts.map(factText).join(' ');
    for (const care of [/hidratante gelado/, /pós-sol/, /protetor solar/, /banho quente/, /3 a 15 dias/]) assert.match(aftercareFacts, care);
    // A manutenção só entra para máquina, combo ou promoção das amigas, e só com a manutenção ativa no catálogo.
    const maintenance = messages.aftercare.facts.find(fact => typeof fact === 'object');
    assert.match(maintenance.text, /^Manutenção: retorno de 3 a 15 dias/);
    assert.match(maintenance.text, /responder por aqui/, 'o jeito de marcar só vale junto com a manutenção');
    const ids = new Set(CATALOG.map(([externalId]) => externalId));
    for (const [done, needed] of Object.entries(maintenance.if_active_for_service)) {
      assert.ok(ids.has(done) && ids.has(needed), done + ' -> ' + needed);
      assert.match(needed, /^manutencao/);
    }
    assert.deepEqual(Object.keys(maintenance.if_active_for_service).sort(), ['combo_chora_boy_360', 'combo_chora_boy_express', 'maquina_360',
      'maquina_express', 'promocao_amigas_combo_chora_boy_express', 'promocao_amigas_maquina_express']);
    assert.equal(messages.aftercare.facts.filter(fact => /manutenção/i.test(factText(fact))).length, 1, 'nenhum outro fato fala da manutenção');
    assert.doesNotMatch(aftercareFacts, /valor especial|desconto/, 'a manutenção da Máquina 360 está sem valor fora da Black');
    const reminderFacts = messages.reminder.facts.join(' ');
    for (const item of [/banho tomado/, /sem óleo/, /óculos de sol/, /toalha/]) assert.match(reminderFacts, item);
    assert.match(messages.reminder.objective, /confirma a presença/);
    assert.doesNotMatch(JSON.stringify(messages), /R\$|reais|\d+,\d{2}|5 a 15/i);
  } finally { await db.close(); }
});

test('Arte Bronze ligada: o Gemini escreve com o modelo do tenant e o contexto fechado; as duas saem uma vez', async () => {
  const db = await setup();
  try {
    await db.exec(read(CONFIG));
    await enableBoth(db);
    await dueAppointments(db);
    const { result, sends, prompts } = await dispatch(db);
    assert.deepEqual(result.map(item => [item.kind, item.status]).sort(), [['aftercare', 'sent'], ['reminder', 'sent']]);
    assert.equal(prompts.length, 2, 'uma chamada ao Gemini por mensagem');
    for (const prompt of prompts) assert.match(prompt.url, new RegExp('/models/' + MODEL.replace(/\./g, '\\.') + ':generateContent$'));
    const aftercareInput = prompts.find(prompt => prompt.input.kind === 'aftercare').input;
    assert.equal(aftercareInput.customer_first_name, 'Ana');
    assert.deepEqual(aftercareInput.appointment.services, ['Máquina 360']);
    assert.ok(aftercareInput.facts.some(fact => /^Manutenção:/.test(fact)), 'na Black, a manutenção da 360 está ativa');
    assert.match(aftercareInput.voice, /Thaís/);
    const reminderInput = prompts.find(prompt => prompt.input.kind === 'reminder').input;
    assert.equal(reminderInput.customer_first_name, 'Bia');
    assert.deepEqual(reminderInput.appointment.services, ['Máquina Express']);
    assert.equal(sends.find(item => item.number === '5521988887777').text, fakeWriter(aftercareInput));
    assert.equal(sends.find(item => item.number === '5521977776666').text, fakeWriter(reminderInput));
    const second = await dispatch(db);
    assert.deepEqual(second.sends, [], 'a segunda rodada não reenvia');
    assert.deepEqual(second.prompts, [], 'nem chama o Gemini de novo');
  } finally { await db.close(); }
});

test('Arte Bronze depois do 04: quem fez a Máquina 360 não é convidada para a manutenção desativada; a Express é', async () => {
  const db = await setup();
  try {
    await db.exec(read(CONFIG));
    await enableBoth(db);
    // Como o 04_fim_black.sql deixa o item em 11/12.
    await db.query("update tenant_service_catalog set active = false where tenant_id = $1 and external_id = 'manutencao_maquina_360'", [tenant]);
    await db.query(`insert into appointments(tenant_id, title, starts_at, ends_at, status, channel_type, external_conversation_id, contact_name, metadata, created_at)
      values ($1, 'Máquina 360', now() - interval '26 hours', now() - interval '25 hours', 'completed', 'whatsapp', $2, 'Ana Paula Lima', $3, now() - interval '5 days'),
             ($1, 'Máquina Express', now() - interval '26 hours', now() - interval '25 hours', 'completed', 'whatsapp', '5521977776666@s.whatsapp.net', 'Bia', $4, now() - interval '5 days')`,
    [tenant, chat, { services: ['Máquina 360'] }, { services: ['Máquina Express'] }]);
    const { result, sends, prompts } = await dispatch(db);
    assert.deepEqual(result.map(item => [item.kind, item.status]), [['aftercare', 'sent'], ['aftercare', 'sent']]);
    const byService = Object.fromEntries(prompts.map(prompt => [prompt.input.appointment.services[0], prompt.input]));
    assert.equal(byService['Máquina 360'].facts.some(fact => /manutenção/i.test(fact)), false);
    assert.equal(byService['Máquina Express'].facts.some(fact => /^Manutenção:/.test(fact)), true);
    assert.doesNotMatch(sends.find(item => item.number === '5521988887777').text, /manutenção/i);
    assert.match(sends.find(item => item.number === '5521977776666').text, /manutenção é de 3 a 15 dias/);
  } finally { await db.close(); }
});

test('Arte Bronze: texto do Gemini com valor em reais não sai e a linha fica para nova tentativa, sem frase pronta', async () => {
  const db = await setup();
  try {
    await db.exec(read(CONFIG));
    await enableBoth(db);
    await dueAppointments(db);
    const priced = input => input.kind === 'aftercare' ? 'Como ficou seu bronze? A manutenção sai por R$ 60,00 🤎 Beijos, Thaís' : fakeWriter(input);
    const { result, sends } = await dispatch(db, { writer: priced });
    assert.deepEqual(result.map(item => [item.kind, item.status]).sort(), [['aftercare', 'retry'], ['reminder', 'sent']]);
    assert.equal(sends.length, 1);
    const { rows } = await db.query("select status, attempts, error from appointment_message_jobs where kind = 'aftercare'");
    assert.equal(rows[0].status, 'retry');
    assert.equal(rows[0].attempts, 1);
    assert.match(rows[0].error, /^audit:money \| /);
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
