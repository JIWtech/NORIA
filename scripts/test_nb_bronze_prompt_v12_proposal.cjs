'use strict';
// Propostas 08 (prompt v12), 12 (mensagem de nome recusado) e 15 (regra em um lugar só) da NB Bronze e seus rollbacks, em PGlite.
// O rollback precisa devolver exatamente o que estava no NORIA-prod em 2026-12-24. Os md5 e os valores de business_facts abaixo foram
// lidos de lá por consulta somente leitura (tenant_settings, tenant clinica_nubia_oficial); nada foi escrito em produção.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const root = path.join(__dirname, '..');
// Lido sempre em LF, como no git: com core.autocrlf=true o checkout do Windows traz CRLF e o md5 deixa de bater.
const readLf = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const client = file => readLf('clients/clinica_nubia_oficial/' + file);
const proposal = name => ({ sql: client(name + '.sql'), rollback: client(name + '_rollback.sql') });
const PROMPT = proposal('08_proposta_prompt_v12_pipeline');
const MESSAGES = proposal('12_proposta_mensagens_bloqueio_reserva');
const SINGLE = proposal('15_proposta_regra_em_um_lugar');
const V11 = client('prompts/system_prompt_diva_v11.txt');
const V12 = client('prompts/system_prompt_diva_v12.txt');
const NB = '563a93cd-a5c1-4412-a65f-be2e2d41bb88';
const OTHER = '11111111-1111-4111-8111-111111111111';
const OLD_REV = 'nubia-2026-11-11-diva-v11';
const NEW_REV = 'nubia-2026-12-24-diva-v12-pipeline';
const PROD_MD5 = { prompt: 'dad05fbaf27e7871f77c24f4b19362a6', audience: 'a478a655a8d8da096ce6e9abef39de3a',
  policies: '1c4b5f15ebe2abb85488ddf6d31d2764', group_booking: '810c62a857f30b9c4813b57dbfed634c' };
const POLICIES = ['Tolerancia de atraso de 5 minutos. Depois disso a vaga pode ser cancelada.', 'Pagamento em dinheiro deve ser levado trocado, por gentileza.',
  'Agende um horario em que realmente possa comparecer.', 'Atendimentos apos 17h, domingos e feriados tem acrescimo de R$ 10,00.',
  'Agendamento confirmado mediante pagamento antecipado de 50%, sujeito a verificacao humana do sinal.', 'Sinal nao reembolsavel em caso de cancelamento.',
  'Remarcacoes com minimo de 24h de antecedencia ou, excepcionalmente, ate 8h antes.',
  'Cancelamentos fora do prazo, faltas ou atraso acima de 5 minutos resultam em perda do sinal.', 'Atendimento exclusivo para o público feminino (não atendemos homens).'];
const AUDIENCE = { exclusive_to: 'female', allow_proxy_booking_for_female: true,
  policy: 'Nosso espaço e todos os nossos atendimentos são dedicados exclusivamente para mulheres ✨ Se você estiver procurando um cuidado especial para alguma mulher (esposa, namorada, mãe ou amiga), vai ser um prazer te ajudar a escolher tudo pra ela 💖' };
const GROUP = { mode: 'one_at_a_time',
  policy: 'Cliente e amiga podem agendar juntas quando as duas fizerem procedimento: cada uma tem o seu agendamento, o seu horário e o seu sinal de 50%, e o agendamento é feito uma pessoa por vez.' };
const FACTS = { name: 'NB Bronze', audience: AUDIENCE, policies: POLICIES, group_booking: GROUP, fees: { after_17h_sundays_holidays: 10 } };
const SEED = {
  system_prompt: V11, prompt_revision: OLD_REV, business_facts: FACTS, payment: { deposit_percentage: 50 },
  approved_messages: { enabled: true, blocks: { catalogo: { text: 'x' } } }, noria_turn_pipeline: { enabled: true, rollout: 'all' },
};

async function database(patch = {}) {
  const db = new PGlite();
  await db.exec(`create table public.tenants(id uuid primary key, slug text);
    create table public.tenant_settings(tenant_id uuid primary key, settings jsonb, updated_at timestamptz);
    insert into public.tenants values ('${NB}', 'clinica_nubia_oficial'), ('${OTHER}', 'outro');`);
  const seed = JSON.stringify({ ...SEED, ...patch });
  await db.query('insert into public.tenant_settings values ($1, $2, null), ($3, $2, null)', [NB, seed, OTHER]);
  return db;
}
const settingsOf = async (db, id = NB) => (await db.query('select settings from public.tenant_settings where tenant_id = $1', [id])).rows[0].settings;
const edit = (db, keys, value) => db.query('update public.tenant_settings set settings = jsonb_set(settings, $2::text[], $3::jsonb) where tenant_id = $1', [NB, keys, JSON.stringify(value)]);
// A proposta que aborta deixa a transação aberta em erro: desfaz antes de conferir o estado.
async function assertAborts(db, sql, code) {
  const before = [await settingsOf(db), await settingsOf(db, OTHER)];
  await assert.rejects(db.exec(sql), code);
  await db.exec('rollback');
  assert.deepEqual([await settingsOf(db), await settingsOf(db, OTHER)], before, 'nada foi gravado');
}
// Aplica, confere o estado exato, recusa reaplicar, desfaz até o estado de produção e recusa desfazer de novo.
async function assertRoundTrip({ sql, rollback }, expected, code) {
  const db = await database();
  await db.exec(sql);
  assert.deepEqual(await settingsOf(db), expected);
  assert.deepEqual(await settingsOf(db, OTHER), SEED, 'outro tenant intacto');
  await assertAborts(db, sql, new RegExp(code));
  await db.exec(rollback);
  assert.deepEqual(await settingsOf(db), SEED);
  await assertAborts(db, rollback, new RegExp(code + '_ROLLBACK'));
}

test('ponto de partida é o estado de produção: prompt v11 e business_facts com os md5 lidos no ar', async () => {
  const { rows } = await (await database()).query(`select md5(settings->>'system_prompt') prompt, md5((settings#>'{business_facts,audience}')::text) audience,
    md5((settings#>'{business_facts,policies}')::text) policies, md5((settings#>'{business_facts,group_booking}')::text) group_booking
    from public.tenant_settings where tenant_id = $1`, [NB]);
  assert.deepEqual(rows[0], PROD_MD5);
});

test('08: troca só o prompt e a revisão, só na NB Bronze, e o rollback devolve o estado exato', () =>
  assertRoundTrip(PROMPT, { ...SEED, system_prompt: V12, prompt_revision: NEW_REV }, 'NB_BRONZE_PROMPT_V12'));

test('08: aborta se o prompt ou a revisão no ar mudaram, ou se o texto do arquivo foi alterado', async () => {
  await assertAborts(await database({ prompt_revision: 'edicao-manual' }), PROMPT.sql, /não é o v11 esperado/);
  await assertAborts(await database({ system_prompt: V11 + ' editado' }), PROMPT.sql, /não é o v11 esperado/);
  await assertAborts(await database(), PROMPT.sql.replace(/\n/g, '\r\n'), /o texto deste arquivo foi alterado/);
  await assertAborts(await database({ system_prompt: V12 + ' editado', prompt_revision: NEW_REV }), PROMPT.rollback, /não é o v12/);
});

test('12: cria só a mensagem de nome recusado, sem copiar a política de público, e o rollback devolve o estado exato', () => {
  const message = /to_jsonb\('([^']+)'::text\)/.exec(MESSAGES.sql)[1];
  assert.match(message, /nome e sobrenome reais/);
  return assertRoundTrip(MESSAGES, { ...SEED, business_facts: { ...FACTS, audience: { ...AUDIENCE, invalid_name_message: message } } }, 'NB_BRONZE_MENSAGENS_BLOQUEIO');
});

test('15: público só em audience e percentual do sinal só em payment, e o rollback devolve o estado exato', async () => {
  const policies = POLICIES.slice(0, 8);
  policies[4] = 'Agendamento confirmado mediante pagamento antecipado do sinal, sujeito a verificacao humana.';
  const group = { ...GROUP, policy: GROUP.policy.replace('sinal de 50%', 'sinal') };
  await assertRoundTrip(SINGLE, { ...SEED, business_facts: { ...FACTS, policies, group_booking: group } }, 'NB_BRONZE_REGRA_UNICA');
  const texts = JSON.stringify([policies, group]);
  assert.doesNotMatch(texts, /50|homens|feminino/);
});

test('12 e 15: abortam se a configuração mudou antes da proposta ou depois dela', async () => {
  const cases = [[MESSAGES, ['business_facts', 'audience', 'policy']], [SINGLE, ['business_facts', 'policies', '0']], [SINGLE, ['business_facts', 'group_booking', 'policy']]];
  for (const [{ sql, rollback }, keys] of cases) {
    const before = await database();
    await edit(before, keys, 'outro texto');
    await assertAborts(before, sql, /nada foi gravado/);
    const after = await database();
    await after.exec(sql);
    await edit(after, keys, 'outro texto');
    await assertAborts(after, rollback, /ROLLBACK/);
  }
  await assertAborts(await database({ payment: { deposit_percentage: 30 } }), SINGLE.sql, /nada foi gravado/);
});

test('08, 12 e 15 são independentes: aplicam em qualquer ordem e cada rollback desfaz só a sua', async () => {
  const [a, b] = [await database(), await database()];
  for (const { sql } of [PROMPT, MESSAGES, SINGLE]) await a.exec(sql);
  for (const { sql } of [SINGLE, MESSAGES, PROMPT]) await b.exec(sql);
  assert.deepEqual(await settingsOf(a), await settingsOf(b));
  for (const { rollback } of [PROMPT, MESSAGES, SINGLE]) await a.exec(rollback);
  assert.deepEqual(await settingsOf(a), SEED);
});

test('v12 não descreve mais nada que só a V1 usa', () => {
  const onlyV1 = ['action=', 'approved_reply', 'message_keys', 'price_claims', 'service_price', 'service_deposit', 'business_fee', 'official_facts', 'approved_messages',
    'known_customer_name', 'current_message_ids', 'time_evidence', 'unit_evidence', 'state.unit_id', 'supported_services', 'recall_previous', 'create_appointment',
    'check_availability', 'received_at', 'scheduling.duration_minutes', 'business.fees', '[ACAO', 'Retorne apenas o JSON'];
  for (const term of onlyV1) {
    assert.ok(V11.includes(term), term + ' existe no v11 (a lista não envelheceu)');
    assert.ok(!V12.includes(term), term);
  }
});

test('v12 não repete fato, número nem decisão que tem outro dono', () => {
  assert.doesNotMatch(V12.replace(/\d a \d frases|em 1 ou 2|no máximo 1 emoji/g, ''), /\d/, 'número é da configuração');
  for (const owned of ['reembols', 'remarca', 'tolerância', 'trocado', 'domicílio', 'clínica;', 'acréscimo', 'exclusivamente mulheres', 'nome completo real', 'HH:mm',
    'opening', 'catálogo aprovado', 'Exigem', 'Ficam com a equipe']) assert.ok(!V12.includes(owned), owned);
});

test('todo campo técnico citado no v12 existe no motor ou na EXT', () => {
  const code = readLf('n8n/sources/noria_core.js') + readLf('n8n/sources/nubia_extension.js');
  const SERVICES = ['bronze_jato_corpo_todo', 'detox_corporal_mousse_clareador', 'potencia_classico_ou_sol_jato', 'potencia_premium_jato', 'potencia_comfort_jato'];
  const fields = [...new Set(V12.match(/\b[a-z]+(?:[_.][a-z0-9]+)+\b/g))].filter(term => !SERVICES.includes(term));
  assert.deepEqual(fields, ['decision.reservation_state', 'execution.reservation']);
  for (const field of fields) for (const part of field.split('.')) assert.ok(new RegExp('\\b' + part + '\\b').test(code), field);
});

test('v12 mantém a persona do v11, linha a linha', () => {
  const kept = V11.split('\n').filter(line => V12.split('\n').includes(line));
  for (const start of ['Atendimento WhatsApp da NB Bronze', '- NUNCA diga que é', '- NUNCA diga "Eu sou a Núbia"', '- NÃO repita']) assert.ok(kept.some(line => line.startsWith(start)), start);
});

test('o texto das propostas é o dos arquivos em prompts/', () => {
  const md5 = text => crypto.createHash('md5').update(text).digest('hex');
  assert.ok(PROMPT.sql.includes('$prompt$' + V12 + '$prompt$') && PROMPT.sql.includes(md5(V12)));
  assert.ok(PROMPT.rollback.includes('$rollback$' + V11 + '$rollback$') && PROMPT.rollback.includes(md5(V12)));
});
