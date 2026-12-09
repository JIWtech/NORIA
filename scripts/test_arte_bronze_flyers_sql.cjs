// Arte Bronze: flyers (12, aplicada em 09/12/2026) e o atributo shows_prices da tabela de preços (13).
// Contrato: a 13 marca só o flyer tabela_precos, não muda a revisão do prompt, pode rodar de novo e o rollback volta o estado
// da 12; sem a 12 aplicada a 13 recusa. Outro tenant nunca muda.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const read = file => fs.readFileSync(path.join(__dirname, '../clients/arte_bronze', file), 'utf8').replace(/\r\n/g, '\n');
const tenant = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const outro = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
const sql12 = read('12_flyers_arte_bronze.sql');
const reschedule = sql12.match(/v_old_reschedule text := '([^']*)';/)[1];

async function setup({ apply12 = true } = {}) {
  const db = new PGlite();
  await db.exec(`create table tenant_settings(tenant_id uuid primary key, settings jsonb default '{}', updated_at timestamptz);`);
  await db.query('insert into tenant_settings(tenant_id, settings) values ($1, $2), ($3, $4)', [tenant,
    { system_prompt: 'Regras\n' + reschedule, prompt_revision: 'arte_bronze_recepcao_v2_5_saudacao_sinal', payment: { enabled: true } },
    outro, { flyers: [{ id: 'tabela_precos', active: true }] }]);
  if (apply12) await db.exec(sql12);
  return db;
}

const settingsOf = async (db, id = tenant) => (await db.query('select settings from tenant_settings where tenant_id = $1', [id])).rows[0].settings;

test('13 marca só a tabela de preços, mantém a revisão e a ordem, e roda de novo sem mudar nada', async () => {
  const db = await setup();
  const before = await settingsOf(db);
  await db.exec(read('13_flyer_precos_arte_bronze.sql'));
  const after = await settingsOf(db);
  assert.equal(after.prompt_revision, before.prompt_revision);
  assert.deepEqual(after.flyers.map(flyer => flyer.id), before.flyers.map(flyer => flyer.id));
  assert.deepEqual(after.flyers.filter(flyer => flyer.shows_prices === true).map(flyer => flyer.id), ['tabela_precos']);
  assert.deepEqual(after.flyers.map(({ shows_prices, ...flyer }) => flyer), before.flyers);
  await db.exec(read('13_flyer_precos_arte_bronze.sql'));
  assert.deepEqual((await settingsOf(db)).flyers, after.flyers);
  assert.deepEqual(await settingsOf(db, outro), { flyers: [{ id: 'tabela_precos', active: true }] });
});

test('rollback da 13 volta os flyers da 12', async () => {
  const db = await setup();
  const before = await settingsOf(db);
  await db.exec(read('13_flyer_precos_arte_bronze.sql'));
  await db.exec(read('13_flyer_precos_arte_bronze_rollback.sql'));
  assert.deepEqual((await settingsOf(db)).flyers, before.flyers);
});

test('sem a 12 aplicada a 13 recusa e não grava', async () => {
  const db = await setup({ apply12: false });
  const before = await settingsOf(db);
  await assert.rejects(db.exec(read('13_flyer_precos_arte_bronze.sql')), /ARTE_BRONZE_FLYER_PRECOS_PRECONDITION/);
  await db.exec('rollback').catch(() => {});
  assert.deepEqual(await settingsOf(db), before);
});
