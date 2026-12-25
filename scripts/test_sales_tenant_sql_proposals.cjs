// Propostas SQL da Gênesis, da JOYERÍA e da NORIA: aplicam, voltam ao estado exato, recusam estado diferente e não tocam em outro
// tenant. Banco em memória (PGlite), sem rede. Rodar: node --test scripts/test_sales_tenant_sql_proposals.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.join(__dirname, '..');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(root, 'app/node_modules'), '@electric-sql/pglite'));
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');

const genesis = '74b57037-9349-4a9e-889c-b65fb63c983a', joyeria = '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74';
const noria = '5c81ca42-5d21-4852-be35-d72bd5131b69';
// No ar, o prompt da NORIA usa \r\n, menos antes do último parágrafo. O md5 conferido pela proposta garante a fidelidade.
const noriaPrompt = () => read('clients/noria/prompts/system_prompt_no_ar_2026-12-24.txt').replace(/\n/g, '\r\n')
  .replace('\r\n\r\nQuando a pessoa pedir para falar com um atendente', '\n\nQuando a pessoa pedir para falar com um atendente');
const other = '00000000-0000-0000-0000-000000000001', policy = 'f69a9870-adce-43fd-8f11-1139c0231cdb';
const steps = [
  { key: '3h', objective: 'Perguntar com leveza se ficou alguma dúvida sobre as alianças e oferecer ajuda com modelo e numeração, sem repetir a mensagem anterior.', delay_minutes: 180 },
  { key: '24h', objective: 'Retomar o interesse lembrando o que a pessoa buscava e oferecer as opções mais escolhidas pelos casais, sem pressão.', delay_minutes: 1440 },
  { key: '15d', objective: 'Última retomada: lembrar que o atendimento é personalizado para modelo, numeração e prazo, de forma acolhedora e sem pressão.', delay_minutes: 21600 },
];

async function fixture() {
  const db = new PGlite();
  await db.exec(`create table tenants(id uuid primary key, slug text);
    create table tenant_settings(tenant_id uuid primary key, settings jsonb, business_hours jsonb, updated_at timestamptz);
    create table follow_up_policies(id uuid primary key, tenant_id uuid, channel_type text, enabled boolean, steps jsonb, updated_at timestamptz);`);
  const genesisPrompt = read('clients/wesley_automoveis/prompts/system_prompt_no_ar_2026-12-24.txt');
  const rows = [
    [genesis, 'wesley_automoveis', { system_prompt: genesisPrompt, prompt_revision: 'wesley-sales-v14.25-contract-alignment-2026-10-23', keep: 1 }],
    [joyeria, 'joyeria', { system_prompt: read('clients/joyeria/prompts/system_prompt_no_ar_2026-12-24.txt'), keep: 1 }],
    [noria, 'noria', { system_prompt: noriaPrompt(), keep: 1 }],
    [other, 'outro', { system_prompt: genesisPrompt, prompt_revision: 'wesley-sales-v14.25-contract-alignment-2026-10-23' }],
  ];
  for (const [id, slug, settings] of rows) {
    await db.query('insert into tenants values ($1,$2)', [id, slug]);
    await db.query("insert into tenant_settings values ($1,$2,'{}',now())", [id, settings]);
  }
  await db.query("insert into follow_up_policies values ($1,$2,'whatsapp',true,$3,now()),($4,$4,'whatsapp',true,$3,now())",
    [policy, joyeria, JSON.stringify(steps), other]);
  return db;
}
const snapshot = async db => ({
  settings: (await db.query('select tenant_id, settings, business_hours from tenant_settings order by tenant_id')).rows,
  policies: (await db.query('select id, steps from follow_up_policies order by id')).rows,
});

const editPrompt = tenant => `update tenant_settings set settings = jsonb_set(settings, '{system_prompt}', to_jsonb((settings->>'system_prompt') || ' x')) where tenant_id = '${tenant}'`;
const proposals = [
  { file: 'clients/joyeria/configuracao/proposta_prompt_sem_conflito_motor', error: /JOYERIA_PROMPT/, drift: editPrompt(joyeria) },
  { file: 'clients/noria/02_proposta_prompt_catalogo_e_equipe', error: /NORIA_PROMPT/, drift: editPrompt(noria) },
  { file: 'clients/wesley_automoveis/19_proposta_alinhamento_prompt', error: /PROMPT_MUDOU/,
    drift: editPrompt(genesis) },
  { file: 'clients/joyeria/configuracao/proposta_horario', error: /JOYERIA_HORARIO/,
    drift: `update tenant_settings set business_hours = '{"start":"08:00"}' where tenant_id = '${joyeria}'` },
  { file: 'clients/joyeria/configuracao/proposta_follow_up_numeracao', error: /JOYERIA_POLITICA/,
    drift: `update follow_up_policies set steps = jsonb_set(steps, '{1,objective}', '"outro"') where id = '${policy}'` },
];
for (const { file, error, drift } of proposals) {
  test(file + ': aplica, desfaz e recusa estado diferente', async () => {
    const db = await fixture();
    try {
      const apply = read(file + '.sql'), rollback = read(file + '_rollback.sql');
      const before = await snapshot(db);
      await db.exec(apply);
      const after = await snapshot(db);
      assert.notDeepEqual(after, before);
      assert.deepEqual(after.settings.find(row => row.tenant_id === other), before.settings.find(row => row.tenant_id === other));
      assert.deepEqual(after.policies.find(row => row.id === other), before.policies.find(row => row.id === other));
      await assert.rejects(db.exec(apply), error);
      await db.exec('rollback');
      await db.exec(rollback);
      assert.deepEqual(await snapshot(db), before);

      await db.exec(drift);
      const drifted = await snapshot(db);
      await assert.rejects(db.exec(apply), error);
      await db.exec('rollback');
      assert.deepEqual(await snapshot(db), drifted);
    } finally { await db.close(); }
  });
  test(file + ': o rollback recusa apagar edição posterior', async () => {
    const db = await fixture();
    try {
      await db.exec(read(file + '.sql'));
      await db.exec(drift);
      const edited = await snapshot(db);
      await assert.rejects(db.exec(read(file + '_rollback.sql')), error);
      await db.exec('rollback');
      assert.deepEqual(await snapshot(db), edited);
    } finally { await db.close(); }
  });
}

test('prompt novo da Gênesis: sem campo inexistente e sem as regras que ficam na EXT', async () => {
  const db = await fixture();
  try {
    await db.exec(read('clients/wesley_automoveis/19_proposta_alinhamento_prompt.sql'));
    const { settings } = (await db.query('select settings from tenant_settings where tenant_id = $1', [genesis])).rows[0];
    const prompt = settings.system_prompt, extension = read('n8n/sources/genesis_extension.js');
    assert.doesNotMatch(prompt, /customer_vehicle\.brand|confirmar o dia|list_requires_criteria|year_evidence_ids/);
    assert.match(prompt, /Preencha sell_vehicle\.brand com a marca canônica/);
    for (const field of ['list_requires_criteria', 'max_items', 'year_evidence_ids']) assert.ok(extension.includes(field), field);
    assert.equal(prompt.match(/deposit_required_for_progress=true/g).length, 1);
    assert.equal(settings.keep, 1);
  } finally { await db.close(); }
});

test('textos novos da JOYERÍA e da NORIA: todas as trocas entram e as frases antigas saem', async () => {
  const db = await fixture();
  try {
    for (const file of ['clients/joyeria/configuracao/proposta_prompt_sem_conflito_motor', 'clients/joyeria/configuracao/proposta_follow_up_numeracao',
      'clients/noria/02_proposta_prompt_catalogo_e_equipe']) await db.exec(read(file + '.sql'));
    const prompt = async tenant => (await db.query("select settings->>'system_prompt' as p from tenant_settings where tenant_id = $1", [tenant])).rows[0].p;
    const ring = await prompt(joyeria);
    assert.match(ring, /Troca, ajuste ou reclamação: a equipe assume/);
    assert.match(ring, /Quer que a equipe veja um horário para você\?/);
    assert.doesNotMatch(ring, /Quer que eu veja os horários|reclamação ou atendimento em casa/);
    const own = await prompt(noria);
    assert.match(own, /descrito aqui ou no catálogo de serviços\./);
    assert.match(own, /descritos aqui nem no catálogo\./);
    assert.match(own, /Você atende a qualquer hora\.$/);
    assert.equal(own.match(/o mais breve possível/g).length, 1);
    const after = (await db.query('select steps from follow_up_policies where id = $1', [policy])).rows[0].steps;
    assert.doesNotMatch(JSON.stringify(after), /numeração|casais/);
    assert.deepEqual(after.map(({ key, delay_minutes }) => ({ key, delay_minutes })), steps.map(({ key, delay_minutes }) => ({ key, delay_minutes })));
  } finally { await db.close(); }
});

test('horário da JOYERÍA aparece no painel como segunda a sexta, das 9h às 17h', async () => {
  const { formatBusinessHoursSummary } = await import(pathToFileURL(path.join(root, 'app/src/features/settings/utils/businessHours.js')));
  const db = await fixture();
  try {
    await db.exec(read('clients/joyeria/configuracao/proposta_horario.sql'));
    const { business_hours } = (await db.query('select business_hours from tenant_settings where tenant_id = $1', [joyeria])).rows[0];
    const summary = JSON.stringify(formatBusinessHoursSummary(business_hours));
    assert.match(summary, /Segunda a Sexta/i);
    assert.match(summary, /09:00 às 17:00/);
  } finally { await db.close(); }
});
