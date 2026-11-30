// 30/11/2026: o clipe de anexo do painel não enviava nada. O painel passa a subir o arquivo em
// channel-media/<slug>/outbound/ e o roteador envia pela Evolution. Este teste roda a política
// de upload (migração 20261130120000) com RLS real sobre storage.objects, numa cópia mínima do esquema do Supabase.
// Rodar: MAGIA_TEST_MODULES=app/node_modules node --test scripts/test_channel_media_operator_upload.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.resolve(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const root = path.join(__dirname, '..');
const READ_POLICY = fs.readFileSync(path.join(root, 'supabase/migrations/014_channel_media_storage.sql'), 'utf8');
const MIGRATION = fs.readFileSync(path.join(root, 'supabase/migrations/20261130120000_channel_media_operator_upload.sql'), 'utf8');
const ROLLBACK = fs.readFileSync(path.join(root, 'supabase/migrations_pending_review/20261130120000_channel_media_operator_upload_rollback.sql'), 'utf8');

const SALON = '11111111-1111-1111-1111-111111111111';
const OTHER = '22222222-2222-2222-2222-222222222222';
const UNDERSCORE = '33333333-3333-3333-3333-333333333333';
const LOOKALIKE = '44444444-4444-4444-4444-444444444444';
const OPERATOR = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const INACTIVE = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const UNDERSCORE_OPERATOR = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

// Cópia mínima do que o Supabase oferece: papéis, auth.uid(), storage.buckets/objects e storage.foldername.
const SCHEMA = `
create role anon; create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table public.tenants(id uuid primary key, slug text unique not null, name text);
create table public.tenant_members(tenant_id uuid, user_id uuid, role text, status text);
create schema storage;
create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint);
create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb);
create function storage.foldername(name text) returns text[] language plpgsql as $f$
declare _parts text[];
begin
  select string_to_array(name, '/') into _parts;
  return _parts[1:array_length(_parts,1)-1];
end $f$;
alter table storage.objects enable row level security;
grant usage on schema storage, auth, public to authenticated, anon;
grant select, insert on storage.objects to authenticated, anon;
grant select on public.tenants, public.tenant_members to authenticated, anon;
grant execute on function storage.foldername(text), auth.uid() to authenticated, anon;
insert into public.tenants values
  ('${SALON}', 'salon', 'Salão'), ('${OTHER}', 'other', 'Outro'),
  ('${UNDERSCORE}', 'a_b', 'Com sublinhado'), ('${LOOKALIKE}', 'axb', 'Parecido');
insert into public.tenant_members values
  ('${SALON}', '${OPERATOR}', 'agent', 'active'),
  ('${SALON}', '${INACTIVE}', 'agent', 'inactive'),
  ('${UNDERSCORE}', '${UNDERSCORE_OPERATOR}', 'owner', 'active');
`;

async function database({ withMigration = true, rollback = false } = {}) {
  const db = new PGlite();
  await db.exec(SCHEMA);
  await db.exec(READ_POLICY);
  if (withMigration) await db.exec(MIGRATION);
  if (rollback) await db.exec(ROLLBACK);
  return db;
}

// Tenta inserir como o usuário dado; devolve true se a política permitiu.
async function canUpload(db, { user, role = 'authenticated', bucket = 'channel-media', name }) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user || '']);
  await db.exec(`set role ${role}`);
  try {
    await db.query('insert into storage.objects(bucket_id, name) values ($1, $2)', [bucket, name]);
    return true;
  } catch (error) {
    if (/row-level security/i.test(error.message)) return false;
    throw error;
  } finally {
    await db.exec('reset role');
  }
}

test('operador ativo sobe anexo na pasta outbound do próprio tenant', async () => {
  const db = await database();
  assert.equal(await canUpload(db, { user: OPERATOR, name: 'salon/outbound/0b6f.pdf' }), true);
});

test('upload sem a migração é recusado (estado de produção antes da correção)', async () => {
  const db = await database({ withMigration: false });
  assert.equal(await canUpload(db, { user: OPERATOR, name: 'salon/outbound/0b6f.pdf' }), false);
});

test('não escreve na pasta de outro tenant', async () => {
  const db = await database();
  assert.equal(await canUpload(db, { user: OPERATOR, name: 'other/outbound/0b6f.pdf' }), false);
});

test('não escreve fora de outbound (mídia recebida do WhatsApp) nem em subpastas', async () => {
  const db = await database();
  assert.equal(await canUpload(db, { user: OPERATOR, name: 'salon/whatsapp/5521_s.whatsapp.net/abc.jpg' }), false);
  assert.equal(await canUpload(db, { user: OPERATOR, name: 'salon/outbound/sub/abc.jpg' }), false);
  assert.equal(await canUpload(db, { user: OPERATOR, name: 'salon/abc.jpg' }), false);
  assert.equal(await canUpload(db, { user: OPERATOR, name: 'salon/outbound/../other/outbound/x.pdf' }), false);
});

test('bucket diferente, membro inativo e anônimo são recusados', async () => {
  const db = await database();
  assert.equal(await canUpload(db, { user: OPERATOR, bucket: 'public-assets', name: 'salon/outbound/0b6f.pdf' }), false);
  assert.equal(await canUpload(db, { user: INACTIVE, name: 'salon/outbound/0b6f.pdf' }), false);
  assert.equal(await canUpload(db, { role: 'anon', name: 'salon/outbound/0b6f.pdf' }), false);
});

test("slug com '_' não vira curinga: membro de a_b não escreve em axb", async () => {
  const db = await database();
  assert.equal(await canUpload(db, { user: UNDERSCORE_OPERATOR, name: 'a_b/outbound/x.pdf' }), true);
  assert.equal(await canUpload(db, { user: UNDERSCORE_OPERATOR, name: 'axb/outbound/x.pdf' }), false);
});

test('rollback remove a permissão de upload', async () => {
  const db = await database({ rollback: true });
  assert.equal(await canUpload(db, { user: OPERATOR, name: 'salon/outbound/0b6f.pdf' }), false);
});
