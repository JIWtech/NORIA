// Arte Bronze: pergunta de preço com a promoção do mês e os flyers (14, pedido da Thaís em 09/12/2026).
// Contrato: parte do prompt real de produção (11 + 12 + 13), a tabela continua só a partir de 11/12, o prompt cabe no que o
// revisor lê, a 04 roda por cima e os rollbacks voltam o estado anterior. Outro tenant nunca muda.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const read = file => fs.readFileSync(path.join(__dirname, '../clients/arte_bronze', file), 'utf8').replace(/\r\n/g, '\n');
const tenant = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const outro = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
const promptV25 = read('11_saudacao_e_sinal_v25.sql').match(/\$prompt\$([\s\S]*?)\$prompt\$/)[1];
const REVISOR_LE = 16000; // conversation_adapter.cjs: salon_rules é cortado neste tamanho.

async function setup({ prompt = promptV25 } = {}) {
  const db = new PGlite();
  await db.exec(`create table tenant_settings(tenant_id uuid primary key, settings jsonb default '{}', business_hours jsonb default '{}', updated_at timestamptz);
    create table tenant_service_catalog(tenant_id uuid, external_id text, price numeric(10,2), notes text, active boolean, updated_at timestamptz);`);
  await db.query('insert into tenant_settings(tenant_id, settings) values ($1, $2), ($3, $4)', [tenant,
    { system_prompt: prompt, prompt_revision: 'arte_bronze_recepcao_v2_5_saudacao_sinal', payment: { enabled: true } },
    outro, { system_prompt: 'Outro', flyers: [{ id: 'tabela_precos' }] }]);
  await db.exec(read('12_flyers_arte_bronze.sql'));
  await db.exec(read('13_flyer_precos_arte_bronze.sql'));
  return db;
}
const settingsOf = async (db, id = tenant) => (await db.query('select settings from tenant_settings where tenant_id = $1', [id])).rows[0].settings;

test('14: preço passa a ser promoção do mês com flyer, sem diferenciais, e o resto do prompt fica igual', async () => {
  const db = await setup();
  const before = await settingsOf(db);
  await db.exec(read('14_promocao_do_mes_com_flyer.sql'));
  const after = await settingsOf(db);
  assert.equal(after.prompt_revision, 'arte_bronze_recepcao_v2_7_promocao_com_flyer');
  assert.match(after.system_prompt, /VALORES E PROMOÇÃO DO MÊS\nQuando a cliente perguntar valor/);
  // A condição de cada flyer fica no trigger_hint, que só aparece com o flyer válido; no prompt a IA a seguia fora da validade.
  assert.doesNotMatch(after.system_prompt, /tabela_precos|promocao_black|comparativo_maquinas/);
  assert.match(after.system_prompt, /Em pergunta de preço, não cite diferenciais\./);
  assert.doesNotMatch(after.system_prompt, /diferenciais em 1 frase curta com suas palavras antes do preço|e depois dê o preço/);
  for (const section of ['ATENDIMENTO', 'O ESPAÇO', 'SERVIÇOS E PREÇOS', 'PAGAMENTO E SINAL', 'AGENDAMENTO', 'EQUIPE']) {
    assert.equal(after.system_prompt.split('\n' + section + '\n').length, before.system_prompt.split('\n' + section + '\n').length, section);
  }
  assert.deepEqual(after.payment, before.payment);
  assert.deepEqual(await settingsOf(db, outro), { system_prompt: 'Outro', flyers: [{ id: 'tabela_precos' }] });
});

test('14: a tabela leva o comparativo antes e a pergunta na legenda, e continua só a partir de 11/12', async () => {
  const db = await setup();
  const before = await settingsOf(db);
  await db.exec(read('14_promocao_do_mes_com_flyer.sql'));
  const after = await settingsOf(db);
  const byId = settings => Object.fromEntries(settings.flyers.map(flyer => [flyer.id, flyer]));
  const { tabela_precos: tabela, comparativo_maquinas: comparativo, endereco, aviso_sem_remarcacao: aviso } = byId(after);
  assert.deepEqual(tabela.send_before, ['comparativo_maquinas']);
  assert.match(tabela.caption, /qual máquina você prefere, e qual dia e horário/);
  assert.match(tabela.trigger_hint, /perguntar valor, preço ou promoção/);
  assert.equal(tabela.valid_from, '2026-12-11T00:00:00-03:00', 'até 10/12 valem os preços da Black, diferentes dos da tabela');
  assert.equal(tabela.shows_prices, true);
  assert.deepEqual([comparativo, endereco, aviso], [byId(before).comparativo_maquinas, byId(before).endereco, byId(before).aviso_sem_remarcacao]);
  // Até 10/12 a pergunta de preço leva a imagem do comparativo; ela vence antes de a tabela entrar, sem dia em branco.
  const black = byId(after).promocao_black;
  assert.equal(black.storage_path, comparativo.storage_path);
  assert.equal(Date.parse(tabela.valid_from) - Date.parse(black.valid_until), 1000);
  assert.deepEqual(after.flyers.map(flyer => flyer.id), [...before.flyers.map(flyer => flyer.id), 'promocao_black']);
});

test('14: o prompt continua inteiro para o revisor, antes e depois da 04', async () => {
  const db = await setup();
  await db.exec(read('14_promocao_do_mes_com_flyer.sql'));
  assert.ok((await settingsOf(db)).system_prompt.length < REVISOR_LE);
  await db.exec(read('04_fim_black.sql'));
  const after = await settingsOf(db);
  assert.ok(after.system_prompt.length < REVISOR_LE);
  assert.equal(after.prompt_revision, 'arte_bronze_recepcao_v3_pos_black');
  assert.doesNotMatch(after.system_prompt, /Black|10\/12/);
  assert.match(after.system_prompt, /VALORES E PROMOÇÃO DO MÊS/);
});

test('rollbacks: o da 04 volta a v2.7 e o da 14 volta a v2.6; fora de ordem o da 14 recusa', async () => {
  const db = await setup();
  const v26 = await settingsOf(db);
  await db.exec(read('14_promocao_do_mes_com_flyer.sql'));
  const v27 = await settingsOf(db);
  await db.exec(read('04_fim_black.sql'));
  await assert.rejects(db.exec(read('14_promocao_do_mes_com_flyer_rollback.sql')), /ARTE_BRONZE_V27_ROLLBACK_PRECONDITION/);
  await db.exec('rollback');
  await db.exec(read('04_fim_black_rollback.sql'));
  assert.deepEqual(await settingsOf(db), v27);
  await db.exec(read('14_promocao_do_mes_com_flyer_rollback.sql'));
  assert.deepEqual(await settingsOf(db), v26);
});

test('14 recusa rodar duas vezes e recusa um prompt diferente, sem gravar', async () => {
  const db = await setup();
  await db.exec(read('14_promocao_do_mes_com_flyer.sql'));
  await assert.rejects(db.exec(read('14_promocao_do_mes_com_flyer.sql')), /ARTE_BRONZE_V27_PRECONDITION/);
  await db.exec('rollback');
  const drifted = await setup({ prompt: promptV25.replace('e depois dê o preço.', 'e então dê o preço.') });
  const before = await settingsOf(drifted);
  await assert.rejects(drifted.exec(read('14_promocao_do_mes_com_flyer.sql')), /ARTE_BRONZE_V27_PROMPT_DRIFT/);
  await drifted.exec('rollback');
  assert.deepEqual(await settingsOf(drifted), before);
});
