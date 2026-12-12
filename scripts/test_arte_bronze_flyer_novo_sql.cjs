// Arte Bronze: flyer novo da Tabela de Dezembro (17, pedido do João em 12/12/2026: "faça exatamente como tá no novo flyer").
// Contrato: o flyer tabela_precos passa a usar a imagem nova (que precisa estar no Storage), a Intensificação de máquina, que
// o flyer novo não tem, sai do catálogo (desativada, não apagada), o catálogo ativo fica igual à imagem, nada mais muda (prompt,
// outros flyers, outros itens, horários) e o rollback volta exatamente o estado anterior.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const read = file => fs.readFileSync(path.join(__dirname, '../clients/arte_bronze', file), 'utf8').replace(/\r\n/g, '\n');
const tenant = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const outro = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
const promptV25 = read('11_saudacao_e_sinal_v25.sql').match(/\$prompt\$([\s\S]*?)\$prompt\$/)[1];
const SQL = '17_flyer_tabela_dezembro_v3.sql';
const ROLLBACK = '17_flyer_tabela_dezembro_v3_rollback.sql';
const ANTIGA = 'arte_bronze/flyers/tabela_dezembro_v2.jpg';
const NOVA = 'arte_bronze/flyers/tabela_dezembro_v3.jpg';
// Flyer novo que a Thaís mandou (12/12/2026), inteiro: sem a Intensificação de máquina.
const FLYER_NOVO = {
  maquina_express: '65.00', maquina_360: '130.00', combo_chora_boy_express: '100.00', combo_chora_boy_360: '160.00',
  promocao_amigas_maquina_express: '55.00', promocao_amigas_combo_chora_boy_express: '90.00',
  clareamento_pelos: '25.00', intensificacao: '30.00',
  manutencao: '50.00', manutencao_maquina_360: '90.00', manutencao_combo_chora_boy_express: '80.00', manutencao_combo_chora_boy_360: '120.00',
  acrescimo_horario_extra: '10.00',
};
// Catálogo como em produção em 10/12/2026 antes da 04 (o mesmo do teste da 04).
const CATALOGO = [
  ['clareamento_pelos', 25], ['combo_chora_boy_360', 150], ['combo_chora_boy_express', 90], ['intensificacao', 30], ['manutencao', 50],
  ['manutencao_combo_chora_boy_360', 130], ['manutencao_combo_chora_boy_express', 80], ['manutencao_maquina_360', 90],
  ['maquina_360', 110], ['maquina_express', 60], ['promocao_amigas_combo_chora_boy_express', 80], ['promocao_amigas_maquina_express', 50],
];

async function setup({ imagem = true, tom = true } = {}) {
  const db = new PGlite();
  await db.exec(`create schema storage;
    create table storage.objects(bucket_id text, name text);
    insert into storage.objects values ('product-catalog', '${ANTIGA}');
    create table tenant_settings(tenant_id uuid primary key, settings jsonb default '{}', business_hours jsonb default '{}', updated_at timestamptz);
    create table tenant_service_catalog(id uuid primary key default gen_random_uuid(), tenant_id uuid, external_source text default 'arte_bronze',
      external_id text, category text, name text, description text, billing_unit text, price numeric(10,2), estimated_hours numeric,
      notes text, metadata jsonb default '{}', active boolean default true, updated_at timestamptz);`);
  if (imagem) await db.query('insert into storage.objects values ($1, $2)', ['product-catalog', NOVA]);
  await db.query('insert into tenant_settings(tenant_id, settings) values ($1, $2), ($3, $4)', [tenant,
    { system_prompt: promptV25, prompt_revision: 'arte_bronze_recepcao_v2_5_saudacao_sinal', payment: { enabled: true, ack_message: 'Recebi seu comprovante, minha maravilhosa! ok', confirmation_message: 'Prontinho, maravilhosa! ok' },
      fallback_message: 'Recebi sua mensagem, minha maravilhosa! ok',
      appointment_request: { received_template: 'Só um momento, minha maravilhosa! ok', confirmation_template: 'Prontinho, maravilhosa! ok' } },
    outro, { flyers: [{ id: 'tabela_precos', storage_path: ANTIGA }] }]);
  for (const [externalId, price] of CATALOGO) {
    // A 09 só roda sobre a nota original da Manutenção Máquina 360.
    const notes = externalId === 'manutencao_maquina_360' ? 'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.' : null;
    await db.query('insert into tenant_service_catalog(tenant_id, external_id, name, price, notes) values ($1, $2, $2, $3, $4)',
      [tenant, externalId, price, notes]);
  }
  await db.query(`insert into tenant_service_catalog(tenant_id, external_id, name, price) values ($1, 'intensificacao_maquina', 'Outro', 20)`, [outro]);
  for (const file of ['09_manutencao_360_black.sql', '12_flyers_arte_bronze.sql', '13_flyer_precos_arte_bronze.sql',
    '14_promocao_do_mes_com_flyer.sql', '15_video_combo_chora_boy.sql', '04_fim_black.sql', ...(tom ? ['16_tom_da_thais.sql'] : [])]) {
    await db.exec(read(file));
  }
  return db;
}
async function estado(db, tenantId = tenant) {
  const { settings, business_hours: businessHours } = (await db.query(
    'select settings, business_hours from tenant_settings where tenant_id = $1', [tenantId])).rows[0];
  const catalogo = (await db.query(`select external_id, name, description, price::text as price, notes, metadata, active
    from tenant_service_catalog where tenant_id = $1 order by external_id`, [tenantId])).rows;
  return { settings, businessHours, catalogo };
}

test('17: tabela_precos usa a imagem nova e o catálogo ativo fica igual ao flyer novo', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read(SQL));
  const depois = await estado(db);
  assert.equal(depois.settings.flyers.find(flyer => flyer.id === 'tabela_precos').storage_path, NOVA);
  const ativos = Object.fromEntries(depois.catalogo.filter(row => row.active).map(row => [row.external_id, row.price]));
  assert.deepEqual(ativos, Object.fromEntries(Object.entries(FLYER_NOVO).sort(([a], [b]) => a.localeCompare(b))));
  // A Intensificação de máquina é desativada, não apagada: o rollback volta o item igual.
  const maquina = depois.catalogo.find(row => row.external_id === 'intensificacao_maquina');
  assert.deepEqual([maquina.price, maquina.active], ['20.00', false]);
  // Só isso muda: prompt, outros flyers, outros campos do flyer, horários e outros itens ficam iguais.
  const { arte_bronze_v32_rollback: backup, flyers, ...resto } = depois.settings;
  const { flyers: flyersAntes, ...restoAntes } = antes.settings;
  assert.deepEqual(resto, restoAntes);
  assert.deepEqual(flyers, flyersAntes.map(flyer => (flyer.id === 'tabela_precos' ? { ...flyer, storage_path: NOVA } : flyer)));
  assert.deepEqual(backup, { flyers: flyersAntes });
  assert.deepEqual(depois.businessHours, antes.businessHours);
  assert.deepEqual(depois.catalogo.filter(row => row.external_id !== 'intensificacao_maquina'),
    antes.catalogo.filter(row => row.external_id !== 'intensificacao_maquina'));
  // Outro tenant não muda.
  const rharo = await estado(db, outro);
  assert.deepEqual([rharo.settings.flyers[0].storage_path, rharo.catalogo[0].active], [ANTIGA, true]);
});

test('17 roda também sem a 16 (não depende do tom)', async () => {
  const db = await setup({ tom: false });
  await db.exec(read(SQL));
  assert.equal((await estado(db)).settings.flyers.find(flyer => flyer.id === 'tabela_precos').storage_path, NOVA);
});

test('rollback do 17 volta exatamente o estado anterior', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read(SQL));
  await db.exec(read(ROLLBACK));
  assert.deepEqual(await estado(db), antes);
});

test('17 recusa, sem gravar: imagem nova ausente, segunda vez e rollback sem a 17', async () => {
  const recusa = async (db, erro, arquivo = SQL) => {
    const antes = await estado(db);
    await assert.rejects(db.exec(read(arquivo)), erro);
    await db.exec('rollback');
    assert.deepEqual(await estado(db), antes);
  };
  await recusa(await setup({ imagem: false }), /ARTE_BRONZE_V32_IMAGEM_AUSENTE/);
  const aplicado = await setup();
  await aplicado.exec(read(SQL));
  await recusa(aplicado, /ARTE_BRONZE_V32_PRECONDITION/);
  await recusa(await setup(), /ARTE_BRONZE_V32_ROLLBACK_PRECONDITION/, ROLLBACK);
});
