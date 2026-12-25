'use strict';
// A proposta que acelera a lista de conversas tem de devolver exatamente o que a versão no ar devolve.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(
  process.env.MAGIA_TEST_MODULES || path.join(require('node:os').tmpdir(), 'magia-diag-tools/node_modules'),
  '@electric-sql/pglite'
));
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const noAr = read('supabase/migrations/20261119143447_conversation_latest_events_light_lateral.sql');
const proposta = read('supabase/migrations_pending_review/conversation_latest_events_light_indice.sql');

async function banco() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated;
    create table channel_events(id uuid primary key default gen_random_uuid(), tenant_slug text not null, channel_type text not null,
      external_conversation_id text, service text, ai_provider text, message_text text, raw_payload jsonb, ai_usage jsonb, created_at timestamptz);
    create index on channel_events(tenant_slug, channel_type, external_conversation_id);
    create index on channel_events(tenant_slug, channel_type, external_conversation_id, created_at desc);
    alter table channel_events enable row level security;
    create policy leitura on channel_events for select to authenticated using (tenant_slug = current_setting('teste.cliente', true));
    grant select on channel_events to authenticated;
    -- 60 conversas em dois canais e dois clientes, com horários repetidos, eventos de bastidor e conversa sem id.
    insert into channel_events(tenant_slug, channel_type, external_conversation_id, service, ai_provider, message_text, raw_payload, ai_usage, created_at)
    select case when n % 5 = 0 then 'outro' else 'cliente' end,
      case when n % 3 = 0 then 'instagram' else 'whatsapp' end,
      case when n % 97 = 0 then null else 'conversa ' || (n * 7 % 60) end,
      case when n % 11 = 0 then 'kanban_move' when n % 13 = 0 then 'noria_pipeline_pin' end,
      case when n % 17 = 0 then 'kanban_action' when n % 2 = 0 then 'gemini' end,
      'mensagem ' || n, case when n % 4 = 0 then null else '{"grounding": 1, "flyer_id": "a"}'::jsonb end, '{"tokens": 1}',
      '2026-12-25T00:00:00Z'::timestamptz - ((n * 31 % 400) / 4) * interval '1 day'
    from generate_series(1, 1200) n;
    -- Conversa só com eventos de bastidor: nunca aparece.
    insert into channel_events(tenant_slug, channel_type, external_conversation_id, service, created_at)
    values ('cliente', 'whatsapp', 'so bastidor', 'kanban_move', '2026-12-25T00:00:00Z');`);
  return db;
}
const chamadas = [
  ['cliente', 2000, null, null], ['cliente', 2000, '2026-12-20T00:00:00Z', null], ['cliente', 2000, null, '2026-12-24T00:00:00Z'],
  ['cliente', 2000, '2026-12-10T00:00:00Z', '2026-12-24T00:00:00Z'], ['cliente', 7, null, null], ['cliente', null, null, null],
  ['cliente', 0, null, null], ['outro', 2000, null, null], ['inexistente', 2000, null, null],
];
const ler = async db => {
  const saida = [];
  for (const args of chamadas) saida.push((await db.query('select * from conversation_latest_events_light($1, $2, $3, $4)', args)).rows);
  return saida;
};

test('a versão pelo índice devolve as mesmas linhas, na mesma ordem, em todas as janelas', async () => {
  const db = await banco();
  await db.exec(noAr);
  const antes = await ler(db);
  await db.exec(proposta);
  const depois = await ler(db);
  assert.deepEqual(depois, antes);
  assert.ok(antes[0].length > 40 && antes[1].length > 0 && antes[1].length < antes[0].length, 'a massa exercita as janelas');
  assert.equal(antes[4].length, 7);
  assert.equal(antes[8].length, 0);
  assert.ok(!depois[0].some(row => row.external_conversation_id === 'so bastidor' || row.raw_payload?.grounding || row.ai_usage));
  // Desfazer é rodar de novo a migração no ar.
  await db.exec(noAr);
  assert.deepEqual(await ler(db), antes);
});

test('a RLS continua valendo e visitante não executa', async () => {
  const db = await banco();
  await db.exec(noAr);
  await db.exec(proposta);
  await db.exec("set role authenticated; set teste.cliente = 'outro'");
  assert.equal((await db.query("select * from conversation_latest_events_light('cliente', 2000)")).rows.length, 0);
  assert.ok((await db.query("select * from conversation_latest_events_light('outro', 2000)")).rows.length > 0);
  await db.exec('reset role; set role anon');
  await assert.rejects(db.query("select * from conversation_latest_events_light('outro', 2000)"), /permission denied/);
});
