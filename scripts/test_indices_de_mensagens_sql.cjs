// Proposta de índices de channel_events: mesma regra de unicidade, busca direta pelo id da mensagem e volta idêntica.
// Banco em memória (PGlite), sem rede. Rodar: node --test scripts/test_indices_de_mensagens_sql.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(root, 'app/node_modules'), '@electric-sql/pglite'));
const sql = name => fs.readFileSync(path.join(root, 'supabase/migrations_pending_review', name + '.sql'), 'utf8');

const LOOKUP = "select id from channel_events where tenant_id = '00000000-0000-0000-0000-000000000001' and channel_type = 'whatsapp'"
  + " and direction = 'outbound' and external_message_id = 'msg-777' limit 5";
const insert = (slug, conversation, message) => `insert into channel_events (tenant_slug, channel_type, external_conversation_id, external_message_id)
  values ('${slug}', 'whatsapp', '${conversation}', ${message ? `'${message}'` : 'null'}) on conflict do nothing returning id`;

test('id da mensagem achado direto, mesma unicidade e rollback idêntico', async () => {
  const db = new PGlite();
  try {
    // Índices de produção que disputam a mesma busca, como lidos em 25/12/2026.
    await db.exec(`create table channel_events (id uuid primary key default gen_random_uuid(), tenant_id uuid, tenant_slug text, channel_type text,
        external_conversation_id text, external_message_id text, direction text, created_at timestamptz default now());
      create unique index channel_events_external_message_unique_v2 on channel_events
        (tenant_slug, channel_type, external_conversation_id, external_message_id) where external_message_id is not null;
      create index channel_events_conversation_created_idx on channel_events (tenant_slug, channel_type, external_conversation_id, created_at);
      create index channel_events_conversation_latest_idx on channel_events (tenant_slug, channel_type, external_conversation_id, created_at desc);
      create index channel_events_tenant_id_created_idx on channel_events (tenant_id, created_at desc);
      insert into channel_events (tenant_id, tenant_slug, channel_type, external_conversation_id, external_message_id, direction)
        select '00000000-0000-0000-0000-000000000001', 'loja', 'whatsapp', 'c' || (n % 300), 'msg-' || n, 'outbound' from generate_series(1, 20000) n;
      analyze channel_events;`);
    const indexes = async () => (await db.query("select indexname, indexdef from pg_indexes where tablename = 'channel_events' order by 1")).rows;
    const plan = async () => (await db.query('explain ' + LOOKUP)).rows.map(row => row['QUERY PLAN']).join('\n');
    const before = await indexes();
    const found = (await db.query(LOOKUP)).rows;
    assert.equal(found.length, 1);

    await db.exec(sql('indices_de_mensagens'));
    await db.exec('analyze channel_events');
    assert.match(await plan(), /channel_events_external_message_unique_v3[\s\S]*Index Cond: \(+external_message_id = 'msg-777'/);
    assert.deepEqual((await db.query(LOOKUP)).rows, found);

    // Repetida na mesma conversa não entra; em outra conversa, outro cliente ou sem id, entra.
    assert.equal((await db.query(insert('loja', 'c1', 'msg-1'))).rows.length, 0);
    assert.equal((await db.query(insert('loja', 'outra', 'msg-1'))).rows.length, 1);
    assert.equal((await db.query(insert('outra_loja', 'c1', 'msg-1'))).rows.length, 1);
    assert.equal((await db.query(insert('loja', 'c1', null))).rows.length, 1);
    assert.equal((await db.query(insert('loja', 'c1', null))).rows.length, 1);

    await db.exec(sql('indices_de_mensagens_rollback'));
    assert.deepEqual(await indexes(), before);
  } finally { await db.close(); }
});
