// C1 (auditoria 27/11): usuário autenticado não cria nem altera canais, a instância é única entre tenants
// e a entrada resolve só a instância recebida. Roda em Postgres local (PGlite), sem tocar no Supabase.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const root = path.join(__dirname, '..');
const NAME = '20261127145455_channel_instance_isolation';
const read = (file, dir = 'migrations') => fs.readFileSync(path.join(root, 'supabase', dir, file), 'utf8');
const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const ONBOARDING = 'magia_create_tenant_onboarding(text,text,text,text,text,text,text)';

// Reproduz os privilégios de produção: ALL em channels para anon/authenticated e onboarding liberado a authenticated.
async function setup({ migrate = true, seed = '' } = {}) {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    -- Como no Supabase: função nova nasce executável por anon/authenticated, além de public.
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
    create table tenants(id uuid primary key, slug text, status text);
    create table channels(id serial primary key, tenant_id uuid not null references tenants(id), type text not null,
      name text, external_id text, status text, config jsonb default '{}', unique(tenant_id,type,external_id));
    grant usage on schema public to anon, authenticated, service_role;
    grant all on channels to anon, authenticated, service_role;
    grant select on tenants to service_role;
    grant usage on sequence channels_id_seq to anon, authenticated, service_role;
    create function magia_create_tenant_onboarding(text,text,text,text,text,text,text) returns jsonb language sql as $$select '{}'::jsonb$$;
    revoke all on function ${ONBOARDING} from public;
    grant execute on function ${ONBOARDING} to authenticated;
    insert into tenants values ('${A}','tenant_a','active'),('${B}','tenant_b','active');
    insert into channels(tenant_id,type,external_id,status,config) values ('${A}','whatsapp','Inst-A','active','{"instance_id":"uuid-a"}');
    ${seed}`);
  if (migrate) await db.exec(read(NAME + '.sql'));
  return db;
}
const as = async (db, role, sql) => {
  await db.exec('set role ' + role);
  try { return await db.query(sql); } finally { await db.exec('reset role'); }
};
const insert = (tenant, externalId, config = '{}', type = 'whatsapp') =>
  `insert into channels(tenant_id,type,external_id,status,config) values ('${tenant}','${type}',${externalId === null ? 'null' : `'${externalId}'`},'pending','${config}')`;
const resolve = async (db, instance, role = 'service_role') =>
  (await as(db, role, `select magia_resolve_whatsapp_channel('${instance}') as v`)).rows[0].v;

test('sem a migração a falha se reproduz: authenticated grava a instância de outro tenant', async () => {
  const db = await setup({ migrate: false });
  await as(db, 'authenticated', insert(B, 'inst-a'));
  assert.equal((await db.query('select count(distinct tenant_id)::int n from channels')).rows[0].n, 2);
});

test('a função auxiliar de chaves não fica exposta como RPC a usuários', async () => {
  const db = await setup();
  for (const role of ['authenticated', 'anon']) {
    await assert.rejects(as(db, role, `select magia_channel_instance_keys('a','{}'::jsonb)`), /permission denied/);
  }
});

test('authenticated e anon não criam, alteram nem truncam canais; a leitura continua', async () => {
  const db = await setup();
  for (const role of ['authenticated', 'anon']) {
    await assert.rejects(as(db, role, insert(B, 'x')), /permission denied/);
    await assert.rejects(as(db, role, `update channels set external_id='x'`), /permission denied/);
    await assert.rejects(as(db, role, 'truncate channels'), /permission denied/);
    assert.equal((await as(db, role, 'select count(*)::int n from channels')).rows[0].n, 1);
  }
});

test('a mesma instância não pode existir em dois tenants, em nenhum dos campos e ignorando caixa e símbolos', async () => {
  const db = await setup();
  for (const sql of [
    insert(B, 'inst-a'),
    insert(B, 'In st-A!'),
    insert(B, null, '{"instance_name":"inst.-a"}'),
    insert(B, 'outra', '{"evolution_instance":"INST-A"}'),
    insert(B, 'UUID-A'),
  ]) await assert.rejects(as(db, 'service_role', sql), /CHANNEL_INSTANCE_TAKEN/);
  await as(db, 'service_role', insert(B, 'inst-b'));
  await assert.rejects(as(db, 'service_role', `update channels set config='{"instance":"inst-a"}' where external_id='inst-b'`), /CHANNEL_INSTANCE_TAKEN/);
});

test('o próprio tenant, outros tipos de canal e canais sem identificador continuam permitidos', async () => {
  const db = await setup();
  await as(db, 'service_role', insert(A, 'inst-a'));
  await as(db, 'service_role', insert(B, 'inst-a', '{}', 'telegram'));
  await as(db, 'service_role', insert(A, null));
  await as(db, 'service_role', insert(B, null));
  await as(db, 'service_role', `update channels set status='active' where tenant_id='${A}'`);
});

test('a resolução devolve só os canais da instância recebida, no formato usado pela entrada', async () => {
  const db = await setup();
  await as(db, 'service_role', insert(B, 'inst-b'));
  assert.deepEqual(await resolve(db, 'INST-a'), [{ external_id: 'Inst-A', status: 'active', config: { instance_id: 'uuid-a' }, tenants: { slug: 'tenant_a', status: 'active' } }]);
  assert.equal((await resolve(db, 'uuid-a')).length, 1);
  assert.deepEqual(await resolve(db, 'desconhecida'), []);
  assert.deepEqual(await resolve(db, ''), []);
});

test('só o service_role resolve canais e o onboarding deixa de estar liberado a usuários comuns', async () => {
  const db = await setup();
  for (const role of ['authenticated', 'anon']) await assert.rejects(resolve(db, 'inst-a', role), /permission denied/);
  const { rows } = await db.query(`select has_function_privilege('authenticated','${ONBOARDING}','execute') as v`);
  assert.equal(rows[0].v, false);
});

test('a migração recusa aplicar quando já existe instância repetida entre tenants', async () => {
  await assert.rejects(setup({ seed: insert(B, 'INST-A') + ';' }), /CHANNEL_INSTANCE_DUPLICATED_BEFORE_MIGRATION/);
});

test('o rollback devolve os privilégios anteriores e remove os objetos', async () => {
  const db = await setup();
  await db.exec(read(NAME + '.rollback.sql', 'migrations_pending_review'));
  await as(db, 'authenticated', insert(B, 'inst-a'));
  const { rows } = await db.query(`select has_function_privilege('authenticated','${ONBOARDING}','execute') as v,
    (select count(*)::int from pg_proc where proname in ('magia_resolve_whatsapp_channel','magia_channel_instance_keys','magia_guard_channel_instance')) as n`);
  assert.deepEqual(rows[0], { v: true, n: 0 });
});
