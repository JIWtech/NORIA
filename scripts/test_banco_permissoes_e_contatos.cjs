// Propostas de banco de 24/12/2026, aplicadas e desfeitas num Postgres local (PGlite) com as políticas lidas em produção.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('../app/node_modules/@electric-sql/pglite');

const sql = name => fs.readFileSync(path.join(__dirname, '../supabase/migrations_pending_review', name + '.sql'), 'utf8');
const uuid = n => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');
const A = uuid(1), B = uuid(2), GENESIS = '74b57037-9349-4a9e-889c-b65fb63c983a';
const DONO = uuid(11), OPERADOR = uuid(12), AGENTE = uuid(13), EX_MEMBRO = uuid(14);
const OLD = ['automation_executions', 'automation_rules', 'conversation_events', 'conversation_tags', 'funnel_stages', 'funnels',
  'integration_health', 'kanban_cards', 'messages', 'opportunities', 'tags', 'teams'];
const FULL = ['ai_agents', 'ai_prompt_versions', 'ai_usage_daily', 'broadcast_campaigns', 'broadcast_contacts', 'team_agents', 'kanban_boards'];

async function fixture() {
  const db = new PGlite();
  const tenantCol = 'id uuid primary key default gen_random_uuid(), tenant_id uuid';
  await db.exec(`create role anon nosuperuser; create role authenticated nosuperuser; create role service_role nosuperuser;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    create table tenants (id uuid primary key, slug text, status text default 'active');
    create table tenant_members (tenant_id uuid, user_id uuid, role text, status text);
    create table users (id uuid primary key, tenant_id uuid, status text);
    create table tenant_settings (${tenantCol}, settings jsonb, constraint tenant_settings_tenant_unique unique (tenant_id));
    create table contacts (${tenantCol}, name text, phone text, external_handle text, source_channel text, metadata jsonb default '{}',
      created_at timestamptz default now(), deleted_at timestamptz);
    create table audit_logs (${tenantCol}, action text not null, entity_type text, entity_id uuid, payload jsonb);
    create table channel_events (${tenantCol}, tenant_slug text);
    ${['channels', 'conversations', 'appointments', 'broadcast_campaign_recipients', 'messages', 'opportunities'].map(t => `create table ${t} (${tenantCol}, contact_id uuid);`).join('\n')}
    ${['tenant_service_catalog', 'teams', 'tags', 'funnels', 'integration_health', 'conversation_events', 'conversation_tags', 'automation_executions', 'kanban_cards', ...FULL].map(t => `create table ${t} (${tenantCol});`).join('\n')}
    create table kanban_columns (${tenantCol}, board_id uuid, name text, constraint kanban_columns_unique_name unique (tenant_id, board_id, name));
    create table funnel_stages (${tenantCol}, funnel_id uuid, name text, constraint funnel_stages_unique_name unique (tenant_id, funnel_id, name));
    create table automation_rules (${tenantCol}, name text, constraint automation_rules_unique_name unique (tenant_id, name));
    revoke insert, select on channel_events from anon;
    revoke insert, update, truncate, references, trigger on channels from anon, authenticated;
    revoke select on kanban_boards, kanban_cards, kanban_columns from anon;
    create function current_tenant_role(p uuid) returns text language sql stable security definer set search_path = public
      as $$ select role from tenant_members where tenant_id = p and user_id = auth.uid() and status = 'active' $$;
    create function can_write_tenant(p uuid) returns boolean language sql stable security definer set search_path = public
      as $$ select coalesce(current_tenant_role(p) in ('owner', 'admin', 'operator'), false) $$;
    create function can_manage_tenant(p uuid) returns boolean language sql stable security definer set search_path = public
      as $$ select coalesce(current_tenant_role(p) in ('owner', 'admin'), false) $$;
    create function is_active_tenant_member(p uuid) returns boolean language sql stable security definer set search_path = public
      as $$ select current_tenant_role(p) is not null $$;
    create function is_tenant_owner(p uuid) returns boolean language sql stable security definer set search_path = public
      as $$ select coalesce(current_tenant_role(p) = 'owner', false) $$;
    do $$ declare t text; begin
      for t in select tablename from pg_tables where schemaname = 'public' loop
        execute format('alter table %I enable row level security', t);
      end loop;
      foreach t in array array['channels', 'contacts', 'conversations', 'teams', 'tenant_settings', 'users', 'tenant_service_catalog'] loop
        execute format('create policy tenant_member_select on %I for select to authenticated using (is_active_tenant_member(tenant_id))', t);
        execute format('create policy tenant_member_insert on %I for insert to authenticated with check (can_write_tenant(tenant_id))', t);
        execute format('create policy tenant_member_update on %I for update to authenticated using (can_write_tenant(tenant_id)) with check (can_write_tenant(tenant_id))', t);
        execute format('create policy tenant_member_delete on %I for delete to authenticated using (can_manage_tenant(tenant_id))', t);
      end loop;
      foreach t in array array['appointments', 'messages', 'audit_logs'] loop
        execute format('create policy tenant_member_select on %I for select to authenticated using (is_active_tenant_member(tenant_id))', t);
      end loop;
    end $$;
    create policy tenant_members_self_read on tenant_members for select to authenticated using (user_id = auth.uid() and status = 'active');
    create policy tenant_self_read on tenants for select to authenticated using (exists (
      select 1 from tenant_members tm where tm.user_id = auth.uid() and tm.status = 'active' and tm.tenant_id = tenants.id));
    create policy channel_events_select_member on channel_events for select to authenticated using (exists (
      select 1 from tenants t join tenant_members tm on tm.tenant_id = t.id
      where tm.user_id = auth.uid() and tm.status = 'active' and (channel_events.tenant_id = t.id or channel_events.tenant_slug = t.slug)));
    create policy ja_embrulhada on team_agents for select to authenticated using (exists (
      select 1 from tenant_members tm where tm.user_id = (select auth.uid()) and tm.tenant_id = team_agents.tenant_id));
    create policy appointments_member_insert on appointments for insert to authenticated with check (false);
    create policy appointments_member_update on appointments for update to authenticated using (false) with check (false);`);
  // O rollback contém as definições exatas de produção: aplicá-lo sobre a base montada acima recria o estado atual.
  await db.exec(`drop policy tenant_member_insert on users; drop policy tenant_member_update on users; drop policy tenant_member_delete on users;`);
  await db.exec(sql('permissoes_politicas_e_indices_rollback'));
  await db.exec(`insert into tenants values ('${A}', 'tenant_a'), ('${B}', 'tenant_b'), ('${GENESIS}', 'wesley_automoveis');
    insert into tenant_members values ('${A}', '${DONO}', 'owner', 'active'), ('${A}', '${OPERADOR}', 'operator', 'active'),
      ('${A}', '${AGENTE}', 'agent', 'active'), ('${A}', '${EX_MEMBRO}', 'operator', 'active');
    insert into tenant_settings (tenant_id, settings) values ('${A}', '{"v":1}'), ('${B}', '{"v":1}');
    insert into channel_events (tenant_id, tenant_slug) values ('${A}', 'tenant_a'), ('${B}', 'tenant_b');
    insert into contacts (tenant_id, name) values ('${A}', 'Cliente A'), ('${B}', 'Cliente B');
    insert into appointments (tenant_id) values ('${A}'), ('${B}');`);
  return db;
}
async function as(db, role, uid, query) {
  await db.exec(`select set_config('app.uid', '${uid || ''}', false); set role ${role}`);
  try { const r = await db.query(query); return { rows: r.rows, changed: r.affectedRows }; }
  catch (error) { return { error: error.message }; }
  finally { await db.exec('reset role'); }
}
// Fotografia de políticas, permissões, funções e índices, com auth.uid() normalizado.
async function snapshot(db) {
  const { rows } = await db.query(`select 'p' k, tablename || '.' || policyname a, concat_ws('|', cmd, roles::text, qual, with_check) b from pg_policies where schemaname = 'public'
    union all select 'g', table_name || '.' || grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated') group by table_name, grantee
    union all select 'i', indexname, indexdef from pg_indexes where schemaname = 'public'
    union all select 'f', proname, pg_get_functiondef(oid) from pg_proc where pronamespace = 'public'::regnamespace
    order by 1, 2`);
  return rows.map(r => ({ ...r, b: String(r.b).replace(/\( SELECT auth\.uid\(\) AS uid\)/g, 'auth.uid()') }));
}

test('permissões: antes, quem saiu da equipe mantinha acesso; depois, perde', async () => {
  const db = await fixture();
  try {
    const leave = `update tenant_members set status = 'inactive' where user_id = '${EX_MEMBRO}'`;
    assert.equal((await as(db, 'authenticated', EX_MEMBRO, `insert into users values ('${EX_MEMBRO}', '${A}', 'active')`)).error, undefined);
    await db.exec(leave);
    assert.deepEqual((await as(db, 'authenticated', EX_MEMBRO, 'select name from contacts')).rows, [{ name: 'Cliente A' }]);
    await db.exec(sql('permissoes_politicas_e_indices'));
    for (const t of ['contacts', 'tenants', 'channel_events', 'appointments']) {
      assert.deepEqual((await as(db, 'authenticated', EX_MEMBRO, `select * from ${t}`)).rows, [], t);
    }
  } finally { await db.close(); }
});

test('permissões: a equipe continua trabalhando, só dentro do próprio cliente', async () => {
  const db = await fixture();
  try {
    await db.exec(sql('permissoes_politicas_e_indices'));
    for (const user of [DONO, OPERADOR, AGENTE]) {
      assert.deepEqual((await as(db, 'authenticated', user, 'select slug from tenants')).rows, [{ slug: 'tenant_a' }]);
      for (const t of ['contacts', 'channel_events', 'appointments', 'tenant_settings']) {
        assert.deepEqual((await as(db, 'authenticated', user, `select distinct tenant_id from ${t}`)).rows, [{ tenant_id: A }], t);
      }
      assert.equal((await as(db, 'authenticated', user, `insert into appointments (tenant_id) values ('${A}')`)).error, undefined);
      assert.match((await as(db, 'authenticated', user, `insert into appointments (tenant_id) values ('${B}')`)).error, /row-level security/);
      assert.match((await as(db, 'authenticated', user, `update tenants set slug = 'x'`)).error, /permission denied/);
      assert.match((await as(db, 'authenticated', user, `insert into users values ('${user}', '${A}', 'active')`)).error, /permission denied/);
    }
    const change = `update tenant_settings set settings = '{"v":2}'`;
    assert.equal((await as(db, 'authenticated', OPERADOR, change)).changed, 0);
    assert.equal((await as(db, 'authenticated', DONO, change)).changed, 1);
  } finally { await db.close(); }
});

test('permissões: visitante sem login não lê nem grava, inclusive em tabela nova', async () => {
  const db = await fixture();
  try {
    await db.exec(sql('permissoes_politicas_e_indices'));
    await db.exec('create table nova (id int)');
    for (const t of ['contacts', 'tenants', 'users', 'channel_events', 'nova']) {
      assert.match((await as(db, 'anon', '', `select * from ${t}`)).error, /permission denied/, t);
      assert.match((await as(db, 'anon', '', `delete from ${t}`)).error, /permission denied/, t);
    }
    assert.equal((await as(db, 'authenticated', DONO, 'select * from nova')).error, undefined);
  } finally { await db.close(); }
});

test('permissões: auth.uid() embrulhado uma vez, e o rollback devolve o estado anterior', async () => {
  const db = await fixture();
  try {
    const before = await snapshot(db);
    await db.exec(sql('permissoes_politicas_e_indices'));
    const { rows } = await db.query(`select policyname, concat(qual, with_check) e from pg_policies where schemaname = 'public' and concat(qual, with_check) like '%auth.uid()%'`);
    for (const { policyname, e } of rows) {
      assert.equal(e.split('auth.uid()').length, e.split('( SELECT auth.uid() AS uid)').length, policyname);
      assert.ok(!/SELECT \( ?SELECT/.test(e), policyname);
    }
    await db.exec(sql('permissoes_politicas_e_indices_rollback'));
    assert.deepEqual(await snapshot(db), before);
  } finally { await db.close(); }
});

const h = n => `55119999900${n}@s.whatsapp.net`;
async function withDuplicates(db) {
  const row = (id, tenant, handle, channel, day) => `('${uuid(id)}', '${tenant}', '${handle}', '${channel}', '2026-01-0${day}')`;
  await db.exec(`insert into contacts (id, tenant_id, external_handle, source_channel, created_at) values
    ${[row(101, A, h(1), 'whatsapp', 1), row(102, A, h(1), 'whatsapp', 2), row(103, A, h(1), 'whatsapp', 3),
    row(104, B, h(1), 'whatsapp', 1), row(105, GENESIS, h(1), 'whatsapp', 1), row(106, GENESIS, h(1), 'whatsapp', 2)].join(',')};
    insert into appointments (id, tenant_id, contact_id) values ('${uuid(201)}', '${A}', '${uuid(102)}'), ('${uuid(202)}', '${B}', '${uuid(104)}');`);
}
const state = async db => (await db.query(`select 'c' k, id, tenant_id x, deleted_at is null ok from contacts
  union all select 'a', id, contact_id, true from appointments order by 1, 2`)).rows;

test('contatos: fica o mais antigo de cada cliente, a referência acompanha e a Gênesis não muda', async () => {
  const db = await fixture();
  try {
    await withDuplicates(db);
    const before = await state(db);
    await db.exec(sql('unir_contatos_repetidos'));
    const active = (await db.query(`select id from contacts where deleted_at is null and external_handle = '${h(1)}' order by id`)).rows.map(r => r.id);
    assert.deepEqual(active, [101, 104, 105, 106].map(uuid));
    assert.equal((await db.query(`select contact_id from appointments where id = '${uuid(201)}'`)).rows[0].contact_id, uuid(101));
    await assert.rejects(db.query(`insert into contacts (tenant_id, external_handle, source_channel) values ('${A}', '${h(1)}', 'whatsapp')`), /duplicate key/);
    await db.exec(sql('unir_contatos_repetidos_rollback'));
    assert.deepEqual(await state(db), before);
    assert.equal((await db.query('select count(*)::int n from audit_logs')).rows[0].n, 0);
  } finally { await db.close(); }
});

test('tabelas sem uso: saem do public, voltam no rollback e a proposta para se houver dados', async () => {
  const db = await fixture();
  try {
    const listed = async schema => (await db.query(`select tablename t from pg_tables where schemaname = '${schema}' order by 1`)).rows.map(r => r.t);
    const before = await listed('public');
    await db.exec(sql('arquivar_tabelas_sem_uso'));
    assert.deepEqual(await listed('arquivo'), OLD);
    await db.exec(sql('arquivar_tabelas_sem_uso_rollback'));
    assert.deepEqual(await listed('public'), before);
    await db.exec(`insert into tags (tenant_id) values ('${A}')`);
    await assert.rejects(db.exec(sql('arquivar_tabelas_sem_uso')), /TABELA_COM_DADOS: tags/);
    await db.exec('rollback');
    assert.deepEqual(await listed('public'), before);
  } finally { await db.close(); }
});
