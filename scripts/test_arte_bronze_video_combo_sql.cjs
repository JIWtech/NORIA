// Arte Bronze: vídeo do Combo Chora Boy na resposta (15, pedido do João em 09/12/2026).
// Contrato: parte do prompt real de produção (11 + 12 + 13 + 14), só o prompt muda, o link é o direto do vídeo, o prompt fica
// abaixo de 10 mil caracteres antes e depois da 04, e os rollbacks voltam o estado anterior.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const read = file => fs.readFileSync(path.join(__dirname, '../clients/arte_bronze', file), 'utf8').replace(/\r\n/g, '\n');
const tenant = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const promptV25 = read('11_saudacao_e_sinal_v25.sql').match(/\$prompt\$([\s\S]*?)\$prompt\$/)[1];
const VIDEO = 'https://www.instagram.com/reel/DX9hJyTB5aY/';
const LIMITE = 10000;

async function setup() {
  const db = new PGlite();
  await db.exec(`create table tenant_settings(tenant_id uuid primary key, settings jsonb default '{}', business_hours jsonb default '{}', updated_at timestamptz);
    create table tenant_service_catalog(tenant_id uuid, external_source text, external_id text, category text, name text, description text,
      billing_unit text, price numeric(10,2), notes text, metadata jsonb, active boolean, updated_at timestamptz);
    create schema storage;
    create table storage.objects(bucket_id text, name text);
    insert into storage.objects values ('product-catalog', 'arte_bronze/flyers/tabela_dezembro_v2.jpg');`);
  await db.query('insert into tenant_settings(tenant_id, settings) values ($1, $2)', [tenant,
    { system_prompt: promptV25, prompt_revision: 'arte_bronze_recepcao_v2_5_saudacao_sinal', payment: { enabled: true } }]);
  for (const file of ['12_flyers_arte_bronze.sql', '13_flyer_precos_arte_bronze.sql', '14_promocao_do_mes_com_flyer.sql']) await db.exec(read(file));
  return db;
}
const settingsOf = async db => (await db.query('select settings from tenant_settings where tenant_id = $1', [tenant])).rows[0].settings;

test('15: resposta sobre o combo leva o link direto do vídeo; só mudam o prompt e a orientação dos flyers de preço', async () => {
  const db = await setup();
  const before = await settingsOf(db);
  await db.exec(read('15_video_combo_chora_boy.sql'));
  const after = await settingsOf(db);
  assert.equal(after.prompt_revision, 'arte_bronze_recepcao_v2_8_video_combo');
  assert.equal(after.system_prompt.split(VIDEO).length - 1, 1);
  // /reels/ (plural) abre o feed com vídeos de outros perfis para quem não está logado.
  assert.doesNotMatch(after.system_prompt, /instagram\.com\/reels\//);
  // O que vem no combo continua sem descrição e com a equipe.
  assert.match(after.system_prompt, /Não descreva o que vem nele/);
  assert.match(after.system_prompt, /o que vem no Combo Chora Boy \(mande o vídeo\) ou o que muda nele além de duração e preço/);
  // Revisão de 09/12: o parcelamento é do serviço, não do sinal, e a regra de outro tipo de bronze aparece uma vez.
  assert.match(after.system_prompt, /Se perguntarem, só o valor dos Combos Chora Boy parcela, em até 2x, não o sinal\./);
  assert.equal((after.system_prompt.match(/outro tipo de bronze/gi) || []).length, 1);
  assert.match(after.system_prompt, /outro tipo de bronze \(não confirme nem negue\)/);
  // "Como funciona" não é "o que vem": o vídeo responde (Gemini real 09/12: ia para a equipe e a IA parava de atender).
  assert.match(after.system_prompt, /Para “como é” ou “como funciona”, basta o vídeo; para “o que vem”, o vídeo e a equipe\./);
  assert.match(after.system_prompt, /o valor do serviço em conversa \(sem nenhum, da Máquina Express e da Máquina 360\)/);
  // Com o link, a tabela continua indo junto: é a legenda dela que pergunta a máquina, o dia e o horário.
  const tabela = after.flyers.find(flyer => flyer.id === 'tabela_precos');
  assert.match(tabela.trigger_hint, /no Combo Chora Boy, os dois valores e o link do vídeo, se ainda não mandou\); termine aí, sem nenhuma pergunta, sempre com a tag desta imagem\./);
  // A imagem da Black também acompanha o preço do combo (a orientação citava só a máquina).
  assert.match(after.flyers.find(flyer => flyer.id === 'promocao_black').trigger_hint, /em geral, de uma máquina ou de um combo\. Orientação:/);
  const priced = ['tabela_precos', 'promocao_black'];
  const unchanged = ({ system_prompt: _a, prompt_revision: _b, arte_bronze_v28_rollback: _c, flyers, ...rest }) => ({ ...rest,
    flyers: flyers.map(({ trigger_hint: hint, ...flyer }) => (priced.includes(flyer.id) ? flyer : { ...flyer, hint })) });
  assert.deepEqual(unchanged(after), unchanged(before));
});

test('15: o prompt fica abaixo de 10 mil caracteres antes e depois da 04, que mantém o vídeo e tira a Black', async () => {
  const db = await setup();
  await db.exec(read('15_video_combo_chora_boy.sql'));
  const now = (await settingsOf(db)).system_prompt;
  assert.ok(now.length < LIMITE, String(now.length));
  await db.exec(read('04_fim_black.sql'));
  const december = await settingsOf(db);
  assert.ok(december.system_prompt.length < LIMITE, String(december.system_prompt.length));
  assert.ok(december.system_prompt.includes(VIDEO));
  assert.doesNotMatch(december.system_prompt, /Black/);
});

test('rollbacks: o da 04 volta a v2.8 e o da 15 volta a v2.7; fora de ordem o da 15 recusa', async () => {
  const db = await setup();
  const v27 = await settingsOf(db);
  await db.exec(read('15_video_combo_chora_boy.sql'));
  const v28 = await settingsOf(db);
  await db.exec(read('04_fim_black.sql'));
  await assert.rejects(db.exec(read('15_video_combo_chora_boy_rollback.sql')), /ARTE_BRONZE_V28_ROLLBACK_PRECONDITION/);
  await db.exec('rollback');
  await db.exec(read('04_fim_black_rollback.sql'));
  assert.deepEqual(await settingsOf(db), v28);
  await db.exec(read('15_video_combo_chora_boy_rollback.sql'));
  assert.deepEqual(await settingsOf(db), v27);
});

test('15 recusa rodar duas vezes e recusa um prompt diferente, sem gravar', async () => {
  const db = await setup();
  await db.exec(read('15_video_combo_chora_boy.sql'));
  await assert.rejects(db.exec(read('15_video_combo_chora_boy.sql')), /ARTE_BRONZE_V28_PRECONDITION/);
  const drifted = await setup();
  await drifted.exec(`update tenant_settings set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(replace(settings->>'system_prompt', 'é um serviço próprio', 'é serviço próprio')))`);
  const before = await settingsOf(drifted);
  await assert.rejects(drifted.exec(read('15_video_combo_chora_boy.sql')), /ARTE_BRONZE_V28_PROMPT_DRIFT/);
  await drifted.exec('rollback');
  assert.deepEqual(await settingsOf(drifted), before);
});
