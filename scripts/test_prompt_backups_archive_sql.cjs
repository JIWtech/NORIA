// Arquivamento das cópias antigas de prompt: saem da configuração, ficam guardadas em audit_logs e voltam idênticas.
// Banco em memória (PGlite), sem rede. Rodar: node --test scripts/test_prompt_backups_archive_sql.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(root, 'app/node_modules'), '@electric-sql/pglite'));
const base = 'supabase/migrations_pending_review/arquivar_copias_antigas_de_prompt';
const apply = fs.readFileSync(path.join(root, base + '.sql'), 'utf8');
const rollback = fs.readFileSync(path.join(root, base + '_rollback.sql'), 'utf8');

// A lista vem do próprio SQL: tenant e chaves arquivadas. A cópia mais recente de cada um precisa continuar na configuração.
const archived = [...apply.matchAll(/\('([0-9a-f-]{36})'::uuid, array\[([^\]]+)\]\)/g)]
  .map(([, tenant, keys]) => ({ tenant, keys: [...keys.matchAll(/'([^']+)'/g)].map(match => match[1]) }));
const kept = {
  'a2defb01-44f8-4eb4-ac28-2b420c995a4c': ['prompt_rollback'],
  '76aff8a0-0466-42b9-a80d-db186ff3d8bd': ['prompt_rollback', 'ic_salon_modelo_rollback'],
  'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3': ['prompt_rollback'],
  '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74': ['prompt_rollback'],
};
const other = '00000000-0000-0000-0000-000000000001';

async function fixture() {
  const db = new PGlite();
  await db.exec(`create table tenant_settings(tenant_id uuid primary key, settings jsonb, business_hours jsonb);
    create table audit_logs(id uuid primary key default gen_random_uuid(), tenant_id uuid, action text not null, entity_type text,
      payload jsonb default '{}', metadata jsonb not null default '{}', created_at timestamptz default now());`);
  for (const { tenant, keys } of archived) {
    const settings = { system_prompt: 'prompt no ar', ai_model: 'modelo' };
    for (const key of [...keys, ...kept[tenant]]) settings[key] = key.startsWith('system_prompt') ? 'texto ' + key : { system_prompt: 'texto ' + key };
    await db.query('insert into tenant_settings values ($1,$2)', [tenant, settings]);
  }
  await db.query('insert into tenant_settings values ($1,$2)', [other, { system_prompt: 'outro', system_prompt_v11_backup: 'fica' }]);
  await db.query("insert into audit_logs(tenant_id, action) values ($1, 'outra_acao')", [other]);
  return db;
}
const settingsOf = async db => Object.fromEntries((await db.query('select tenant_id, settings from tenant_settings')).rows.map(row => [row.tenant_id, row.settings]));

test('as cópias saem da configuração, vão inteiras para audit_logs e o rollback devolve tudo', async () => {
  assert.deepEqual(archived.map(item => item.tenant).sort(), Object.keys(kept).sort());
  const db = await fixture();
  try {
    const before = await settingsOf(db);
    await db.exec(apply);
    const after = await settingsOf(db);
    const logs = (await db.query("select tenant_id, payload from audit_logs where action = 'prompt_backups_archived_20261224'")).rows;
    assert.equal(logs.length, archived.length);
    for (const { tenant, keys } of archived) {
      assert.deepEqual(Object.keys(after[tenant]).sort(), ['ai_model', 'system_prompt', ...kept[tenant]].sort());
      assert.deepEqual(logs.find(row => row.tenant_id === tenant).payload, Object.fromEntries(keys.map(key => [key, before[tenant][key]])));
    }
    assert.deepEqual(after[other], before[other]);

    await assert.rejects(db.exec(apply), /COPIAS_DE_PROMPT_DIFERENTES/);
    await db.exec('rollback');
    await db.exec(rollback);
    assert.deepEqual(await settingsOf(db), before);
    assert.deepEqual((await db.query('select action from audit_logs')).rows, [{ action: 'outra_acao' }]);
    await assert.rejects(db.exec(rollback), /ARQUIVO_DE_COPIAS_INCOMPLETO/);
    await db.exec('rollback');
  } finally { await db.close(); }
});

test('falta de uma cópia cancela tudo, e o rollback não sobrescreve cópia recriada', async () => {
  const db = await fixture();
  try {
    const last = archived.at(-1);
    await db.query('update tenant_settings set settings = settings - $1::text where tenant_id = $2', [last.keys[0], last.tenant]);
    const before = await settingsOf(db);
    await assert.rejects(db.exec(apply), /COPIAS_DE_PROMPT_DIFERENTES/);
    await db.exec('rollback');
    assert.deepEqual(await settingsOf(db), before);
    assert.equal((await db.query('select count(*)::int as n from audit_logs')).rows[0].n, 1);
  } finally { await db.close(); }

  const second = await fixture();
  try {
    await second.exec(apply);
    const { tenant, keys } = archived[0];
    await second.query('update tenant_settings set settings = settings || $1::jsonb where tenant_id = $2', [JSON.stringify({ [keys[0]]: 'nova' }), tenant]);
    const before = await settingsOf(second);
    await assert.rejects(second.exec(rollback), /COPIAS_DE_PROMPT_JA_EXISTEM/);
    await second.exec('rollback');
    assert.deepEqual(await settingsOf(second), before);
  } finally { await second.close(); }
});
