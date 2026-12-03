// Financiamento da Gênesis no CORE: leitura do valor de entrada, política vinda da EXT, coleta progressiva,
// temperatura do lead e recuperação sem texto técnico ao cliente.
// Antes era test_financing_silence_kanban.cjs: recortava funções do CORE por regex e usava o contrato antigo
// de documentos (cpf, cnh, birth_date). A projeção no Kanban foi para app/tests/unit/genesisKanbanProjection.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readSource, loadFunctions } = require('./lib/core_test_harness.cjs');
const { genesisSettings, genesisCoreContext, GENESIS_PRODUCT } = require('./lib/genesis_test_fixture.cjs');

const source = readSource();
const core = loadFunctions(source, undefined, {
  console, Date, JSON, Math, Intl, URL, tenantSlug: 'wesley_automoveis', turn: { boundary_id: 'session-123', messages: [] },
});
// Trecho do finalize entre duas âncoras. Falha alto se o CORE mudar, em vez de testar um recorte vazio.
function block(startText, endText) {
  const start = source.indexOf(startText);
  if (start < 0 || source.indexOf(startText, start + 1) >= 0) throw new Error('Âncora ausente ou repetida: ' + startText);
  const end = source.indexOf(endText, start + startText.length);
  if (end < 0 || source.indexOf(endText, end + 1) >= 0) throw new Error('Âncora final ausente ou repetida: ' + endText);
  return source.slice(start, end);
}
// Valores criados dentro do vm têm outro protótipo; o deepEqual estrito precisa de objetos deste contexto.
const plain = value => JSON.parse(JSON.stringify(value));
const buyer = { payment_mode: 'financing', intent: 'buy', customer_name: '', deposit_cents: null };
const identityByCnh = { identity_document_photo_received: true, identity_document_types: ['cnh'] };
const allDocuments = { ...identityByCnh, birth_date_received: true };

test('salesAmount entende o valor de entrada escrito pelo cliente', () => {
  const cases = [
    ['15 mil e o resto parcela em quantas vezes ?', 1500000],
    ['dou 15 de entrada', 1500000],
    ['15k e o resto financia?', 1500000],
    ['15 mil', 1500000],
    ['15k', 1500000],
    ['tenho 20 de entrada', 2000000],
    ['15 mil de entrada', 1500000],
    ['R$ 15.000,00', 1500000],
    ['consigo dar 15 mil', 1500000],
    ['sem entrada', 0],
    ['tem como fazer sem entrada?', null],
    ['entre 10 e 15 mil', null],
  ];
  for (const [input, expected] of cases) assert.equal(core.salesAmount(input), expected, input);
});

test('a política de financiamento vem da EXT com os documentos configurados no tenant', async () => {
  const policy = core.salesFinancingPolicy(await genesisCoreContext());
  assert.equal(policy.enabled, true);
  assert.equal(policy.collection_enabled, true);
  assert.equal(policy.percent, 30);
  assert.deepEqual(plain(policy.requiredDocuments), ['full_name', 'birth_date', 'identity_document_photo']);
});

test('negócio que não oferece financiamento desliga a política', async () => {
  const context = await genesisCoreContext(genesisSettings(settings => {
    settings.business_facts.financing.offered_by_business = false;
  }));
  const policy = core.salesFinancingPolicy(context);
  assert.equal(policy.enabled, false);
  assert.deepEqual(plain(policy.requiredDocuments), []);
});

test('documento listado sem estar marcado como obrigatório não é cobrado', async () => {
  const context = await genesisCoreContext(genesisSettings(settings => {
    settings.business_facts.financing.required_information.birth_date.required = false;
  }));
  assert.deepEqual(plain(core.salesFinancingPolicy(context).requiredDocuments), ['full_name', 'identity_document_photo']);
});

test('coleta progressiva segue a ordem configurada e aceita a entrada fora de ordem', async () => {
  const context = await genesisCoreContext();
  const first = core.salesFinancingCollection(context, buyer, {}, GENESIS_PRODUCT);
  assert.equal(first.active, true);
  assert.equal(first.next_field, 'customer_name');
  assert.equal(first.ready, false);

  const withDeposit = { ...buyer, deposit_cents: 1500000 };
  const second = core.salesFinancingCollection(context, withDeposit, {}, GENESIS_PRODUCT);
  assert.equal(second.next_field, 'customer_name');
  assert.ok(!second.missing_fields.includes('deposit'));

  const withName = { ...withDeposit, customer_name: 'Carlos da Silva', name_verified: true };
  assert.equal(core.salesFinancingCollection(context, withName, {}, GENESIS_PRODUCT).next_field, 'birth_date');
  assert.equal(core.salesFinancingCollection(context, withName, { birth_date_received: true }, GENESIS_PRODUCT).next_field, 'identity_document_photo');

  const complete = core.salesFinancingCollection(context, withName, allDocuments, GENESIS_PRODUCT);
  assert.equal(complete.ready, true);
  assert.deepEqual(plain(complete.missing_fields), []);
});

test('documento de identidade fora da lista aceita pelo tenant não conta', async () => {
  const context = await genesisCoreContext();
  const state = { ...buyer, deposit_cents: 1500000, customer_name: 'Carlos da Silva', name_verified: true };
  const rgOnly = { identity_document_photo_received: true, identity_document_types: ['rg'], birth_date_received: true };
  assert.equal(core.salesFinancingCollection(context, state, rgOnly, GENESIS_PRODUCT).next_field, 'identity_document_photo');
});

test('temperatura do lead: sem entrada, zero, abaixo de 30%, documentos pendentes e completo', async () => {
  const context = await genesisCoreContext();
  const named = { customer_name: 'Carlos da Silva', name_verified: true };
  const temperature = (state, docs = {}, product = GENESIS_PRODUCT) =>
    core.salesFinancingTemperature({ ...named, ...state }, product, docs, context).temperature;
  assert.equal(temperature({ deposit_cents: null }), 'unknown');
  assert.equal(temperature({ deposit_cents: 0 }), 'cold');
  assert.equal(temperature({ deposit_cents: 300000 }), 'warm');
  assert.equal(temperature({ deposit_cents: 1500000 }), 'warm', 'entrada suficiente com documentos pendentes não é quente');
  assert.equal(temperature({ deposit_cents: 1500000, name_verified: false }, allDocuments), 'warm', 'nome sem verificação não fecha documentos nem vira quente');
  assert.equal(temperature({ deposit_cents: 1500000 }, allDocuments), 'hot');
  assert.equal(temperature({ deposit_cents: 1500000 }, allDocuments, { ...GENESIS_PRODUCT, price_cents: null }), 'unknown', 'sem preço verificado não há quente falso');
});

test('finalize com resposta vazia trata entrada maior que o veículo e retém demais falhas para o operador', () => {
  // Bloco real do runSalesTurnFinalize: entrada acima do preço vira pergunta determinística com o valor;
  // demais falhas ficam em silêncio para o cliente e definem operatorReviewReason / operatorReviewHold.
  const finalizeBlock = block(
    'let visibleReply = mediaOnlyDelivery ?',
    'if (operatorReviewHold) await salesAlertOperator',
  );
  const runFinalize = ({ reply = '', depositValidation = null, product = GENESIS_PRODUCT, event = {}, operatorReviewReason = '' } = {}) => {
    const ctx = {
      mediaOnlyDelivery: false,
      salesUsesStructuredDialogue: () => true,
      naturalPlan: {},
      reply,
      cleanReplyText: core.cleanReplyText,
      afterSales: false,
      saved: { ai_locked: false },
      depositValidation,
      salesMoney: core.salesMoney,
      generated: { product },
      operatorReviewReason,
      event,
      dispatchReviewRequired: false,
      result: null,
    };
    vm.runInNewContext(finalizeBlock + '\nresult = { visibleReply, operatorReviewReason, operatorReviewHold };', ctx);
    return ctx.result;
  };

  const exceeds = runFinalize({
    reply: core.salesRecoverSafeDialogue(),
    depositValidation: { reason: 'exceeds_vehicle_price', deposit_cents: 2500000 },
  });
  assert.match(exceeds.visibleReply, /R\$ 25\.000,00/);
  assert.match(exceeds.visibleReply, /R\$ 18\.000,00/);
  assert.match(exceeds.visibleReply, /maior que o valor do veículo/);
  assert.equal(exceeds.operatorReviewReason, '');
  assert.equal(exceeds.operatorReviewHold, false);

  const emptyReply = runFinalize({ reply: core.salesRecoverSafeDialogue() });
  assert.equal(emptyReply.visibleReply, '');
  assert.equal(emptyReply.operatorReviewReason, 'EMPTY_SALES_REPLY');
  assert.equal(emptyReply.operatorReviewHold, true);

  const otherReason = runFinalize({
    reply: '',
    depositValidation: { reason: 'other_reason', deposit_cents: 1500000 },
    event: { ai_error: 'DIALOGUE_REVIEW_REQUIRED:UNSUPPORTED_FACT' },
  });
  assert.equal(otherReason.visibleReply, '');
  assert.equal(otherReason.operatorReviewReason, 'DIALOGUE_REVIEW_REQUIRED:UNSUPPORTED_FACT');
  assert.equal(otherReason.operatorReviewHold, true);
});
