// Arte Bronze: fim da Black em 10/12 (plano de 06/12/2026, tarefas A1 e A3).
// Contrato: depois do 04_fim_black.sql, nada que a IA lê fala da Black (prompt, notas e preços do catálogo), e o
// rollback do 04 volta exatamente o estado da Black. O 09 marca a Manutenção Máquina 360 como preço da Black.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, 'clients/arte_bronze', file), 'utf8').replace(/\r\n/g, '\n');
const tenant = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const outro = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
const promptV23 = read('07_prompt_revisado.sql').match(/\$prompt\$([\s\S]*?)\$prompt\$/)[1];

// Catálogo como estava em produção em 06/12/2026, depois do 07.
const CATALOGO_BLACK = [
  ['clareamento_pelos', 'Clareamento dos pelos', 25, 'Valor fixo de R$ 25,00.'],
  ['combo_chora_boy_360', 'Combo Chora Boy 360', 150, 'Valor da promoção Black, válido até 10/12. Sinal de 30% do valor. Pode ser parcelado em até 2x.'],
  ['combo_chora_boy_express', 'Combo Chora Boy Express', 90, 'Valor da promoção Black, válido até 10/12. Sinal de 30% do valor. Pode ser parcelado em até 2x.'],
  ['intensificacao', 'Intensificação', 30, 'Valor fixo de R$ 30,00.'],
  ['manutencao', 'Manutenção Máquina Express', 50, 'Valor fixo de R$ 50,00 para retorno de 3 a 15 dias.'],
  ['manutencao_combo_chora_boy_360', 'Manutenção Combo Chora Boy 360', 130, 'Valor fixo de R$ 130,00 para retorno de 3 a 15 dias.'],
  ['manutencao_combo_chora_boy_express', 'Manutenção Combo Chora Boy Express', 80, 'Valor fixo de R$ 80,00 para retorno de 3 a 15 dias.'],
  ['manutencao_maquina_360', 'Manutenção Máquina 360', 90, 'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.'],
  ['maquina_360', 'Máquina 360', 110, 'Valor da promoção Black, válido até 10/12. Exige sinal para reservar; a equipe informa o valor do sinal.'],
  ['maquina_express', 'Máquina Express', 60, 'Valor da promoção Black, válido até 10/12. Exige sinal por vaga para reservar; a equipe informa o valor do sinal.'],
  ['promocao_amigas_combo_chora_boy_express', 'Promoção das amigas: Combo Chora Boy Express', 80, 'Valor por pessoa da promoção Black, válido até 10/12.'],
  ['promocao_amigas_maquina_express', 'Promoção das amigas: Máquina Express', 50, 'Valor por pessoa da promoção Black, válido até 10/12.'],
];
const NOTA_360_BLACK = 'Valor da promoção Black, válido até 10/12, para retorno de 3 a 15 dias.';

// Horário como em produção em 09/12/2026 (leitura): semana normal mais as exceções da Black.
const HORARIO = { holidays: [], schedule: { segunda: { start: '07:00', end: '20:00' }, domingo: { start: '07:00', end: '12:00' } },
  date_hours: { '2026-12-10': { start: '07:00', end: '20:00' } } };
const EXTRAS = { times: ['05:00', '06:00', '20:00', '21:00', '22:00'], surcharge_brl: 10, valid_from: '2026-12-11' };

async function setup({ prompt = promptV23, revision = 'arte_bronze_recepcao_v2_3_revisado' } = {}) {
  const db = new PGlite();
  await db.exec(`create table tenants(id uuid primary key, slug text);
    create table tenant_settings(tenant_id uuid primary key references tenants(id), settings jsonb default '{}',
      business_hours jsonb default '{}', updated_at timestamptz);
    create table tenant_service_catalog(id uuid primary key default gen_random_uuid(), tenant_id uuid references tenants(id),
      external_id text, name text, price numeric(10,2), notes text, active boolean default true, updated_at timestamptz);
    insert into tenants values ('${tenant}', 'arte_bronze'), ('${outro}', 'rharo');`);
  await db.query('insert into tenant_settings(tenant_id, settings, business_hours) values ($1, $2, $3), ($4, $5, $6)', [tenant,
    { system_prompt: prompt, prompt_revision: revision }, HORARIO, outro, { system_prompt: 'Black do Rharo' }, HORARIO]);
  for (const [externalId, name, price, notes] of CATALOGO_BLACK) {
    await db.query('insert into tenant_service_catalog(tenant_id, external_id, name, price, notes) values ($1, $2, $3, $4, $5)',
      [tenant, externalId, name, price, notes]);
  }
  // Outro tenant com nota de Black: o 04 não pode mexer nele.
  await db.query('insert into tenant_service_catalog(tenant_id, external_id, name, price, notes) values ($1, $2, $3, $4, $5)',
    [outro, 'maquina_360', 'Máquina 360', 110, 'Black do Rharo']);
  return db;
}

async function estado(db, tenantId = tenant) {
  const { settings, business_hours: businessHours } = (await db.query('select settings, business_hours from tenant_settings where tenant_id = $1',
    [tenantId])).rows[0];
  const catalogo = (await db.query('select external_id, price::text as price, notes, active from tenant_service_catalog where tenant_id = $1 order by external_id',
    [tenantId])).rows;
  return { settings, businessHours, catalogo };
}
const item = (s, externalId) => s.catalogo.find(row => row.external_id === externalId);

test('09 marca a manutenção 360 como Black até 10/12, sem mudar o preço nem os outros itens', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read('09_manutencao_360_black.sql'));
  const depois = await estado(db);
  assert.equal(item(depois, 'manutencao_maquina_360').notes, NOTA_360_BLACK);
  assert.equal(item(depois, 'manutencao_maquina_360').price, '90.00');
  assert.deepEqual(depois.catalogo.filter(row => row.external_id !== 'manutencao_maquina_360'),
    antes.catalogo.filter(row => row.external_id !== 'manutencao_maquina_360'));
  assert.doesNotMatch(item(depois, 'manutencao_maquina_360').notes, /R\$/);
});

test('09 rodado duas vezes falha com ARTE_BRONZE_09_PRECONDITION', async () => {
  const db = await setup();
  await db.exec(read('09_manutencao_360_black.sql'));
  await assert.rejects(db.exec(read('09_manutencao_360_black.sql')), /ARTE_BRONZE_09_PRECONDITION/);
});

test('rollback do 09 volta a nota antiga', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read('09_manutencao_360_black.sql'));
  await db.exec(read('09_manutencao_360_black_rollback.sql'));
  assert.deepEqual((await estado(db)).catalogo, antes.catalogo);
});

test('04 tira toda a Black do que a IA lê: prompt, notas e preços', async () => {
  const db = await setup();
  await db.exec(read('09_manutencao_360_black.sql'));
  await db.exec(read('04_fim_black.sql'));
  const s = await estado(db);
  assert.equal(s.settings.prompt_revision, 'arte_bronze_recepcao_v3_pos_black');
  assert.doesNotMatch(s.settings.system_prompt, /Black|10\/12/);
  for (const row of s.catalogo) assert.doesNotMatch(row.notes, /Black|10\/12/, row.external_id);
  const precos = Object.fromEntries(s.catalogo.map(row => [row.external_id, row.price]));
  assert.deepEqual({ maquina_express: precos.maquina_express, maquina_360: precos.maquina_360,
    combo_chora_boy_express: precos.combo_chora_boy_express, combo_chora_boy_360: precos.combo_chora_boy_360,
    promocao_amigas_maquina_express: precos.promocao_amigas_maquina_express,
    promocao_amigas_combo_chora_boy_express: precos.promocao_amigas_combo_chora_boy_express },
  { maquina_express: '65.00', maquina_360: '130.00', combo_chora_boy_express: '100.00', combo_chora_boy_360: '160.00',
    promocao_amigas_maquina_express: '55.00', promocao_amigas_combo_chora_boy_express: '90.00' });
  // Tabela de Dezembro (09/12): manutenção da 360 ativa em R$ 90 e do Combo 360 em R$ 120.
  assert.deepEqual([item(s, 'manutencao_maquina_360').active, item(s, 'manutencao_maquina_360').price], [true, '90.00']);
  assert.equal(item(s, 'manutencao_combo_chora_boy_360').price, '120.00');
  // Horários extras estruturados; o horário anterior continua e o prompt não cita a taxa em reais.
  assert.deepEqual(s.businessHours, { ...HORARIO, extra_hours: EXTRAS });
  assert.match(s.settings.system_prompt, /Horários extras disponíveis todos os dias .* 05:00, 06:00, 20:00, 21:00 e 22:00/);
  assert.doesNotMatch(s.settings.system_prompt, /segunda a sábado, 7h às 20h; domingo/);
  assert.doesNotMatch(s.settings.system_prompt, /R\$ ?10/);
  // O resto do prompt v2.3 fica igual: só as duas linhas da Black saem e a do horário muda.
  assert.equal(s.settings.system_prompt.length < promptV23.length, true);
  assert.match(s.settings.system_prompt, /O QUE O ESPAÇO FAZ E O QUE NÃO FAZ/);
  // Outro tenant não muda.
  const rharo = await estado(db, outro);
  assert.equal(rharo.settings.system_prompt, 'Black do Rharo');
  assert.equal(rharo.catalogo[0].notes, 'Black do Rharo');
  assert.deepEqual(rharo.businessHours, HORARIO);
});

test('04 também tira a Black sem o 09 aplicado', async () => {
  const db = await setup();
  await db.exec(read('04_fim_black.sql'));
  const s = await estado(db);
  for (const row of s.catalogo) assert.doesNotMatch(row.notes, /Black|10\/12/, row.external_id);
  assert.equal(item(s, 'manutencao_maquina_360').active, true);
});

test('04 roda sobre o v2.6 aplicado em produção (11 e 12) e o rollback volta ao v2.6', async () => {
  const prompt = (file, tag) => read(file).match(new RegExp('\\$' + tag + '\\$([\\s\\S]*?)\\$' + tag + '\\$'))[1];
  const v26 = prompt('11_saudacao_e_sinal_v25.sql', 'prompt').replace(
    '- avisarem que vão atrasar ou faltar, quiserem mudar um pedido já enviado, ou remarcar ou cancelar um horário confirmado;',
    '- avisarem que vão atrasar ou faltar, quiserem mudar um pedido já enviado, ou remarcar ou cancelar um horário confirmado (se a cliente já tiver horário agendado e pedir alteração de data, envie também [ENVIAR_FLYER:aviso_sem_remarcacao] junto com [HUMANO_SOLICITADO]);');
  const db = await setup({ prompt: v26, revision: 'arte_bronze_recepcao_v2_6_flyers' });
  await db.exec(read('09_manutencao_360_black.sql'));
  const antes = await estado(db);
  await db.exec(read('04_fim_black.sql'));
  const s = await estado(db);
  assert.equal(s.settings.prompt_revision, 'arte_bronze_recepcao_v3_pos_black');
  assert.doesNotMatch(s.settings.system_prompt, /Black|10\/12/);
  assert.match(s.settings.system_prompt, /ENVIAR_FLYER:aviso_sem_remarcacao/);
  assert.deepEqual(s.businessHours.extra_hours, EXTRAS);
  await db.exec(read('04_fim_black_rollback.sql'));
  const depois = await estado(db);
  assert.deepEqual(depois, antes);
});

test('04 aborta com ARTE_BRONZE_FIM_BLACK_DRIFT se uma linha da Black não estiver no prompt, sem mudar nada', async () => {
  const db = await setup({ prompt: promptV23.replace('prorrogada até 10/12', 'até 10/12') });
  await db.exec(read('09_manutencao_360_black.sql'));
  const antes = await estado(db);
  await assert.rejects(db.exec(read('04_fim_black.sql')), /ARTE_BRONZE_FIM_BLACK_DRIFT/);
  await db.exec('rollback');
  assert.deepEqual(await estado(db), antes);
});

test('04 rodado duas vezes falha com ARTE_BRONZE_FIM_BLACK_PRECONDITION', async () => {
  const db = await setup();
  await db.exec(read('09_manutencao_360_black.sql'));
  await db.exec(read('04_fim_black.sql'));
  await assert.rejects(db.exec(read('04_fim_black.sql')), /ARTE_BRONZE_FIM_BLACK_PRECONDITION/);
});

test('rollback do 04 volta preços, notas, prompt e manutenção 360 ativa como na Black', async () => {
  const db = await setup();
  await db.exec(read('09_manutencao_360_black.sql'));
  const antes = await estado(db);
  await db.exec(read('04_fim_black.sql'));
  await db.exec(read('04_fim_black_rollback.sql'));
  const depois = await estado(db);
  assert.deepEqual(depois.catalogo, antes.catalogo);
  assert.deepEqual(depois.businessHours, HORARIO);
  assert.equal(depois.settings.system_prompt, promptV23);
  assert.equal(depois.settings.prompt_revision, 'arte_bronze_recepcao_v2_3_revisado');
  assert.equal('arte_bronze_v3_rollback' in depois.settings, false);
});
