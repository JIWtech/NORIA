// Arte Bronze: fim da Black e entrada da Tabela de Dezembro (04), sobre a v2.8 que está em produção.
// Contrato: depois do 04, nada que a IA lê fala da Black; preços, horários extras, acréscimo e imagem são os da tabela que a
// Thaís mandou em 10/12/2026; e o rollback volta exatamente o estado anterior. O 09 marca a Manutenção Máquina 360 como Black.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const read = file => fs.readFileSync(path.join(__dirname, '../clients/arte_bronze', file), 'utf8').replace(/\r\n/g, '\n');
const tenant = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const outro = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
const promptV25 = read('11_saudacao_e_sinal_v25.sql').match(/\$prompt\$([\s\S]*?)\$prompt\$/)[1];
const IMAGEM = 'arte_bronze/flyers/tabela_dezembro_v2.jpg';
const LIMITE = 10000;

// Catálogo como em produção em 10/12/2026 (leitura), antes do 09 na manutenção da 360.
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
// Imagem "Tabela de Dezembro" da Thaís (10/12), inteira.
const TABELA_DEZEMBRO = {
  intensificacao_maquina: '20.00',
  maquina_express: '65.00', maquina_360: '130.00', combo_chora_boy_express: '100.00', combo_chora_boy_360: '160.00',
  promocao_amigas_maquina_express: '55.00', promocao_amigas_combo_chora_boy_express: '90.00',
  clareamento_pelos: '25.00', intensificacao: '30.00',
  manutencao: '50.00', manutencao_maquina_360: '90.00', manutencao_combo_chora_boy_express: '80.00', manutencao_combo_chora_boy_360: '120.00',
  acrescimo_horario_extra: '10.00',
};

// Horário como em produção em 10/12/2026 (leitura): semana normal mais as exceções da Black.
const HORARIO = { holidays: [], schedule: { segunda: { start: '07:00', end: '20:00' }, domingo: { start: '07:00', end: '12:00' } },
  date_hours: { '2026-12-10': { start: '07:00', end: '20:00' } } };
const EXTRAS = { times: ['05:00', '06:00', '20:30', '21:00', '22:00'], surcharge_brl: 10,
  notice_template: 'Só lembrando: esse é um horário extra, com acréscimo de {taxa} no valor do serviço.' };

async function setup({ imagem = true, v28 = true } = {}) {
  const db = new PGlite();
  await db.exec(`create schema storage;
    create table storage.objects(bucket_id text, name text);
    create table tenants(id uuid primary key, slug text);
    create table tenant_settings(tenant_id uuid primary key references tenants(id), settings jsonb default '{}',
      business_hours jsonb default '{}', updated_at timestamptz);
    create table tenant_service_catalog(id uuid primary key default gen_random_uuid(), tenant_id uuid references tenants(id),
      external_source text default 'arte_bronze', external_id text, category text, name text, description text, billing_unit text,
      price numeric(10,2), estimated_hours numeric, notes text, metadata jsonb default '{}', active boolean default true, updated_at timestamptz);
    insert into tenants values ('${tenant}', 'arte_bronze'), ('${outro}', 'rharo');`);
  if (imagem) await db.query('insert into storage.objects values ($1, $2)', ['product-catalog', IMAGEM]);
  await db.query('insert into tenant_settings(tenant_id, settings, business_hours) values ($1, $2, $3), ($4, $5, $6)', [tenant,
    { system_prompt: promptV25, prompt_revision: 'arte_bronze_recepcao_v2_5_saudacao_sinal', payment: { enabled: true } }, HORARIO,
    outro, { system_prompt: 'Black do Rharo' }, HORARIO]);
  for (const [externalId, name, price, notes] of CATALOGO_BLACK) {
    await db.query('insert into tenant_service_catalog(tenant_id, external_id, name, price, notes) values ($1, $2, $3, $4, $5)',
      [tenant, externalId, name, price, notes]);
  }
  // Outro tenant com nota de Black: o 04 não pode mexer nele.
  await db.query('insert into tenant_service_catalog(tenant_id, external_id, name, price, notes) values ($1, $2, $3, $4, $5)',
    [outro, 'maquina_360', 'Máquina 360', 110, 'Black do Rharo']);
  for (const file of ['09_manutencao_360_black.sql', '12_flyers_arte_bronze.sql', '13_flyer_precos_arte_bronze.sql',
    '14_promocao_do_mes_com_flyer.sql', ...(v28 ? ['15_video_combo_chora_boy.sql'] : [])]) await db.exec(read(file));
  return db;
}

async function estado(db, tenantId = tenant) {
  const { settings, business_hours: businessHours } = (await db.query('select settings, business_hours from tenant_settings where tenant_id = $1',
    [tenantId])).rows[0];
  const catalogo = (await db.query(`select external_id, category, name, description, billing_unit, price::text as price, estimated_hours, notes, metadata, active
    from tenant_service_catalog where tenant_id = $1 order by external_id`, [tenantId])).rows;
  return { settings, businessHours, catalogo };
}
const item = (s, externalId) => s.catalogo.find(row => row.external_id === externalId);

test('09 marca a manutenção 360 como Black, recusa rodar de novo e o rollback volta a nota antiga', async () => {
  const db = await setup();
  assert.equal(item(await estado(db), 'manutencao_maquina_360').notes, NOTA_360_BLACK);
  await assert.rejects(db.exec(read('09_manutencao_360_black.sql')), /ARTE_BRONZE_09_PRECONDITION/);
  await db.exec('rollback');
  await db.exec(read('09_manutencao_360_black_rollback.sql'));
  assert.equal(item(await estado(db), 'manutencao_maquina_360').notes, 'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.');
});

test('04 deixa o catálogo igual à Tabela de Dezembro e tira a Black de tudo que a IA lê', async () => {
  const db = await setup();
  await db.exec(read('04_fim_black.sql'));
  const s = await estado(db);
  assert.equal(s.settings.prompt_revision, 'arte_bronze_recepcao_v3_pos_black');
  assert.deepEqual(Object.fromEntries(s.catalogo.map(row => [row.external_id, row.price])),
    Object.fromEntries(Object.entries(TABELA_DEZEMBRO).sort(([a], [b]) => a.localeCompare(b))));
  assert.ok(s.catalogo.every(row => row.active));
  const { arte_bronze_v3_rollback: _backup, arte_bronze_v28_rollback: _v28, arte_bronze_v27_rollback: _v27, ...live } = s.settings;
  assert.doesNotMatch(JSON.stringify([live.system_prompt, live.flyers, s.catalogo]), /Black|10\/12|promocao_black/);
  // Outro tenant não muda.
  const rharo = await estado(db, outro);
  assert.deepEqual([rharo.settings.system_prompt, rharo.catalogo[0].notes, rharo.businessHours], ['Black do Rharo', 'Black do Rharo', HORARIO]);
});

test('04 cadastra os horários extras da tabela (20:30, não 20:00) e o acréscimo de R$ 10 num valor só', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read('04_fim_black.sql'));
  const s = await estado(db);
  assert.deepEqual(s.businessHours, { ...HORARIO, extra_hours: EXTRAS });
  // O recibo usa surcharge_brl e a resposta da IA usa o catálogo: os dois precisam dizer o mesmo valor.
  const acrescimo = item(s, 'acrescimo_horario_extra');
  assert.equal(Number(acrescimo.price), s.businessHours.extra_hours.surcharge_brl);
  assert.equal(acrescimo.metadata.price_type, 'fixed');
  assert.match(acrescimo.description, /Não é um serviço e não se agenda sozinho/);
  assert.match(s.settings.system_prompt, /Horários extras todos os dias: 05:00, 06:00, 20:30, 21:00 e 22:00, com acréscimo/);
  assert.doesNotMatch(s.settings.system_prompt, /20:00|R\$ ?10/);
  assert.ok(s.settings.system_prompt.length < LIMITE, String(s.settings.system_prompt.length));
  // Só a linha do horário muda no prompt.
  const linhas = texto => texto.split('\n');
  const mudou = linhas(s.settings.system_prompt).filter((linha, i) => linha !== linhas(antes.settings.system_prompt)[i]);
  assert.equal(mudou.length, 1);
  assert.match(mudou[0], /^Atendimento só com horário agendado/);
});

// Gemini real 10/12: sem o item, "quanto é a intensificação de máquina?" recebia os R$ 30,00 da Intensificação.
test('04 cadastra a Intensificação de máquina com o valor da tabela e deixa a diferença e a gestante com a equipe', async () => {
  const db = await setup();
  await db.exec(read('04_fim_black.sql'));
  const s = await estado(db);
  const maquina = item(s, 'intensificacao_maquina');
  assert.deepEqual([maquina.name, maquina.price, maquina.metadata.price_type], ['Intensificação de máquina', '20.00', 'fixed']);
  assert.match(maquina.description, /a equipe explica/);
  assert.match(maquina.notes, /gestante, a equipe confirma/);
  assert.equal(item(s, 'intensificacao').price, '30.00');
});

test('04 põe a tabela nova no ar na hora, até 31/12, e tira o flyer da Black; os outros flyers não mudam', async () => {
  const db = await setup();
  const antes = (await estado(db)).settings.flyers;
  await db.exec(read('04_fim_black.sql'));
  const depois = (await estado(db)).settings.flyers;
  const { valid_from: _de, ...tabela } = antes.find(flyer => flyer.id === 'tabela_precos');
  // Gemini real 10/12 (conversa da Thaís): com dia e hora já ditos, a tabela saía e a legenda perguntava tudo de novo.
  const hint = tabela.trigger_hint.replace('ou pedir a tabela. Orientação:',
    'ou pedir a tabela, mas não se ela já deu dia ou hora para marcar (aí só o preço no texto, e siga o pedido). Orientação:');
  assert.notEqual(hint, tabela.trigger_hint);
  assert.deepEqual(depois, antes.filter(flyer => flyer.id !== 'promocao_black').map(flyer => (flyer.id === 'tabela_precos'
    ? { ...tabela, trigger_hint: hint, storage_path: IMAGEM, valid_until: '2026-12-31T23:59:59-03:00' } : flyer)));
});

test('rollback do 04 volta prompt, flyers, horário, preços e notas, sem deixar o acréscimo', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read('04_fim_black.sql'));
  await db.exec(read('04_fim_black_rollback.sql'));
  assert.deepEqual(await estado(db), antes);
});

test('04 recusa, sem mudar nada: imagem não enviada, versão anterior à v2.8, prompt diferente e segunda vez', async () => {
  const recusa = async (db, erro) => {
    const antes = await estado(db);
    await assert.rejects(db.exec(read('04_fim_black.sql')), erro);
    await db.exec('rollback');
    assert.deepEqual(await estado(db), antes);
  };
  await recusa(await setup({ imagem: false }), /ARTE_BRONZE_FIM_BLACK_IMAGEM_AUSENTE/);
  await recusa(await setup({ v28: false }), /ARTE_BRONZE_FIM_BLACK_PRECONDITION/);
  const diferente = await setup();
  await diferente.exec(`update tenant_settings set settings = jsonb_set(settings, '{system_prompt}', to_jsonb(replace(settings->>'system_prompt', 'domingo, 7h às 12h', 'domingo, 8h às 12h')))`);
  await recusa(diferente, /ARTE_BRONZE_FIM_BLACK_HOURS_DRIFT/);
  const aplicado = await setup();
  await aplicado.exec(read('04_fim_black.sql'));
  await recusa(aplicado, /ARTE_BRONZE_FIM_BLACK_PRECONDITION/);
});
