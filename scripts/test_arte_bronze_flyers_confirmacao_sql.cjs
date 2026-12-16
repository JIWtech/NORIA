// Arte Bronze: flyers que saem juntos na confirmação do sinal (22, pedido da Thaís em 14/12/2026: "tem mais informações para
// enviar depois desse flyzinho (...) é para ir tudo junto").
// Contrato: endereço e aviso passam a usar a imagem nova, o informativo e o "o que trazer" entram, a confirmação leva os
// quatro na ordem combinada, nada mais muda, e o rollback volta exatamente o estado anterior.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8').replace(/\r\n/g, '\n');
const SQL = 'clients/arte_bronze/22_flyers_da_confirmacao.sql';
const ROLLBACK = 'clients/arte_bronze/22_flyers_da_confirmacao_rollback.sql';
const tenant = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const outro = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
const PASTA = 'arte_bronze/flyers/';
const IMAGENS = ['endereco_v2.jpg', 'aviso_sem_remarcacao_v2.jpg', 'informativo_fim_de_ano.jpg', 'o_que_trazer.jpg'];
const ORDEM = ['aviso_sem_remarcacao', 'endereco', 'informativo_fim_de_ano', 'o_que_trazer'];

// Flyers e pagamento como em produção em 15/12/2026 (textos longos resumidos; o SQL não depende deles).
const flyer = (id, arquivo, extra = {}) => ({ id, title: id, active: true, storage_bucket: 'product-catalog', storage_path: PASTA + arquivo,
  mime_type: 'image/jpeg', file_name: arquivo, caption: '', trigger_hint: 'quando usar ' + id, ...extra });
const producao = () => ({
  prompt_revision: 'arte_bronze_recepcao_v3_5_saudacao_inteira', system_prompt: 'prompt',
  flyers: [flyer('endereco', 'endereco.jpg'), flyer('comparativo_maquinas', 'comparativo_maquinas.jpg'),
    flyer('tabela_precos', 'tabela_dezembro_v3.jpg', { valid_until: '2026-12-31T23:59:59-03:00', send_before: ['comparativo_maquinas'], shows_prices: true }),
    flyer('aviso_sem_remarcacao', 'aviso_sem_remarcacao.jpg')],
  payment: { enabled: true, confirmation_message: 'Prontinho, amiga!', confirmation_flyer_id: 'aviso_sem_remarcacao' },
});

async function setup({ imagens = IMAGENS, settings = producao() } = {}) {
  const db = new PGlite();
  await db.exec(`create schema storage; create table storage.objects(bucket_id text, name text);
    create table tenant_settings(tenant_id uuid primary key, settings jsonb default '{}', updated_at timestamptz);`);
  for (const imagem of imagens) await db.query('insert into storage.objects values ($1, $2)', ['product-catalog', PASTA + imagem]);
  await db.query('insert into tenant_settings(tenant_id, settings) values ($1, $2), ($3, $4)', [tenant, settings, outro, producao()]);
  return db;
}
const estado = async (db, id = tenant) => (await db.query('select settings from tenant_settings where tenant_id = $1', [id])).rows[0].settings;
async function recusa(db, erro, arquivo = SQL) {
  const antes = await estado(db);
  await assert.rejects(db.exec(read(arquivo)), erro);
  await db.exec('rollback');
  assert.deepEqual(await estado(db), antes);
}
// As mesmas funções que o roteador e o motor usam para escolher os flyers.
const { activeTenantFlyers, findActiveFlyer } = new Function(read('n8n/sources/shared/flyers.js') + '\nreturn { activeTenantFlyers, findActiveFlyer };')();

test('22: a confirmação leva os quatro flyers na ordem, com as imagens novas, e só isso muda', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read(SQL));
  const depois = await estado(db);
  assert.deepEqual(depois.payment, { ...antes.payment, confirmation_flyer_id: ORDEM });
  const porId = Object.fromEntries(depois.flyers.map(item => [item.id, item]));
  assert.deepEqual(depois.flyers.map(item => item.id),
    ['endereco', 'comparativo_maquinas', 'tabela_precos', 'aviso_sem_remarcacao', 'informativo_fim_de_ano', 'o_que_trazer']);
  // Nos flyers que já existiam, só a imagem do endereço e a do aviso mudam.
  assert.deepEqual(depois.flyers.slice(0, 4), antes.flyers.map(item => (
    item.id === 'endereco' ? { ...item, storage_path: PASTA + 'endereco_v2.jpg' }
      : item.id === 'aviso_sem_remarcacao' ? { ...item, storage_path: PASTA + 'aviso_sem_remarcacao_v2.jpg' } : item)));
  for (const id of ['informativo_fim_de_ano', 'o_que_trazer']) {
    assert.equal(porId[id].caption, '');
    assert.ok(porId[id].title && porId[id].trigger_hint, id);
  }
  const { arte_bronze_v36_rollback: backup, flyers: _f, payment: _p, ...resto } = depois;
  const { flyers, payment, ...restoAntes } = antes;
  assert.deepEqual(resto, restoAntes);
  assert.deepEqual(backup, { flyers, payment });
  assert.deepEqual(await estado(db, outro), producao());
});

test('22: o código dos flyers acha os quatro em dezembro; em janeiro o informativo de fim de ano sai sozinho', async () => {
  const db = await setup();
  await db.exec(read(SQL));
  const settings = await estado(db);
  const achados = quando => ORDEM.filter(id => findActiveFlyer(settings, 'arte_bronze', id, new Date(quando)));
  assert.deepEqual(achados('2026-12-15T12:00:00-03:00'), ORDEM);
  assert.deepEqual(achados('2026-12-31T23:00:00-03:00'), ORDEM);
  assert.deepEqual(achados('2027-01-01T00:10:00-03:00'), ORDEM.filter(id => id !== 'informativo_fim_de_ano'));
  assert.equal(activeTenantFlyers(settings, 'arte_bronze', new Date('2026-12-15T12:00:00-03:00')).length, 6);
});

test('rollback do 22 volta exatamente o estado anterior', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read(SQL));
  await db.exec(read(ROLLBACK));
  assert.deepEqual(await estado(db), antes);
});

test('22 recusa, sem gravar: imagem ausente, segunda vez, configuração diferente da conferida e rollback sem a 22', async () => {
  for (const falta of IMAGENS) {
    await recusa(await setup({ imagens: IMAGENS.filter(item => item !== falta) }), new RegExp('ARTE_BRONZE_V36_IMAGEM_AUSENTE: .*' + falta));
  }
  const aplicado = await setup();
  await aplicado.exec(read(SQL));
  await recusa(aplicado, /ARTE_BRONZE_V36_PRECONDITION/);
  await recusa(await setup(), /ARTE_BRONZE_V36_ROLLBACK_PRECONDITION/, ROLLBACK);
  const base = producao();
  for (const settings of [{ ...base, prompt_revision: 'outra' }, { ...base, payment: { ...base.payment, confirmation_flyer_id: 'endereco' } },
    { ...base, flyers: base.flyers.slice(1) }, { ...base, flyers: [...base.flyers, flyer('o_que_trazer', 'outra.jpg')] },
    { ...base, flyers: base.flyers.map(item => (item.id === 'endereco' ? { ...item, storage_path: PASTA + 'outra.jpg' } : item)) }]) {
    await recusa(await setup({ settings }), /ARTE_BRONZE_V36_PRECONDITION/);
  }
});
