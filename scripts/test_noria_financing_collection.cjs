'use strict';
// Coleta de financiamento da Gênesis no CORE, com a política gerada pela EXT a partir da fixture
// canônica (scripts/lib/genesis_test_fixture.cjs). Contrato vigente: nome completo -> nascimento ->
// foto de documento (CNH ou CPF); a entrada só bloqueia se sales.financing_require_deposit_for_progress.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { readSource, loadFunctions } = require('./lib/core_test_harness.cjs');
const { TENANT_SLUG, genesisSettings, genesisBootstrap, genesisCoreContext, GENESIS_PRODUCT } = require('./lib/genesis_test_fixture.cjs');

const source = readSource();
const product = GENESIS_PRODUCT;
const base = { intent: 'buy', transaction_mode: 'buy', payment_mode: 'financing', customer_name: '', deposit_cents: null };
const allDocuments = { full_name_received: true, birth_date_received: true, identity_document_photo_received: true, identity_document_types: ['cnh'] };

let officialPromise;
function official() {
  officialPromise = officialPromise || genesisCoreContext(genesisSettings());
  return officialPromise;
}

// Todas as funções do CORE num contexto isolado, com a política de cliente que a EXT publica.
function harness(context) {
  return loadFunctions(source, undefined, {
    tenantSlug: TENANT_SLUG, tenantBusinessRules: context.noria_client_policy, console, Date, URL, Map, Set, JSON, Intl,
    turn: { boundary_id: 'session', messages: [] }, salesCatalogRuntimeAudit: { status: 'not_checked' },
  }, ['salesDialogueTopics', 'salesNaturalDialogue']);
}

async function collection(state = {}, docs = {}, item = product, context) {
  const ctx = context || await official();
  return harness(ctx).salesFinancingCollection(ctx, { ...base, ...state }, docs, item);
}

// Trecho do runTurn entre duas âncoras. Falha alto se o CORE mudar, em vez de testar um recorte vazio.
function block(startText, endText) {
  const start = source.indexOf(startText);
  if (start < 0 || source.indexOf(startText, start + 1) >= 0) throw new Error('Âncora ausente ou repetida: ' + startText);
  const end = source.indexOf(endText, start + startText.length);
  if (end < 0) throw new Error('Âncora final ausente: ' + endText);
  return source.slice(start, end);
}

test('primeiro nome não conclui nome completo', async () => {
  assert.equal((await collection({ customer_name: 'Maria', name_verified: true })).next_field, 'customer_name');
  assert.equal((await collection({ customer_name: 'Maria de Souza', name_verified: true })).next_field, 'birth_date');
});

test('nome completo sem name_verified ainda deixa customer_name pendente', async () => {
  assert.equal((await collection({ customer_name: 'Maria de Souza' })).next_field, 'customer_name');
  assert.equal((await collection({ customer_name: 'Maria de Souza', name_verified: false })).next_field, 'customer_name');
});

test('a ordem segue a configuração: nascimento antes da foto do documento', async () => {
  const afterBirth = await collection({ customer_name: 'Maria de Souza', name_verified: true }, { birth_date_received: true });
  assert.equal(afterBirth.next_field, 'identity_document_photo');
  assert.equal(afterBirth.next_requirement, 'documents');
});

test('entrada desconhecida não paralisa a coleta quando a política não a exige', async () => {
  const r = await collection({ customer_name: 'Maria de Souza', name_verified: true, deposit_cents: null }, allDocuments);
  assert.equal(r.ready, true);
  assert.deepEqual([...r.missing_fields], []);
});

test('política que exige entrada pede o valor depois dos documentos e aceita entrada zero', async () => {
  const ctx = await genesisCoreContext(genesisSettings(s => { s.sales.financing_require_deposit_for_progress = true; }));
  assert.equal((await collection({ customer_name: 'Maria de Souza', name_verified: true }, allDocuments, product, ctx)).next_field, 'deposit');
  for (const cents of [0, 10000, 500000]) {
    assert.equal((await collection({ customer_name: 'Maria de Souza', name_verified: true, deposit_cents: cents }, allDocuments, product, ctx)).ready, true);
  }
});

test('OCR completo não pede nome nem nascimento novamente', async () => {
  const r = await collection({}, allDocuments);
  assert.equal(r.full_name_complete, true);
  assert.equal(r.ready, true);
});

test('à vista, cartão e consulta de política não iniciam coleta bancária', async () => {
  for (const payment_mode of ['cash', 'credit_card', 'unknown']) {
    const r = await collection({ payment_mode });
    assert.equal(r.active, false);
    assert.equal(r.ready, false);
  }
});

test('venda própria não inicia financiamento de estoque', async () => {
  assert.equal((await collection({ intent: 'sell', transaction_mode: 'sell' })).active, false);
});

test('sem produto ou com SKU vendido não encaminha financiamento completo', async () => {
  for (const item of [null, { ...product, status: 'sold' }, { ...product, offerable: false }]) {
    const r = await collection({ customer_name: 'Maria de Souza', name_verified: true }, allDocuments, item);
    assert.equal(r.ready, false);
    assert.equal(r.next_field, 'purchase_product');
  }
});

test('política pode exigir apenas parte dos documentos', async () => {
  const ctx = await genesisCoreContext(genesisSettings(s => { s.sales.required_financing_documents = ['identity_document_photo']; }));
  const r = await collection({}, { identity_document_photo_received: true, identity_document_types: ['cpf'] }, product, ctx);
  assert.equal(r.ready, true);
});

test('schema permite à IA registrar modalidade e evidência em vez de perder contexto', async () => {
  const schema = harness(await official()).salesDialogueSalesSchema();
  assert.ok(schema.properties.state.required.includes('payment_mode'));
  assert.ok(schema.properties.state.required.includes('payment_evidence'));
  assert.ok(schema.properties.state.properties.payment_mode.enum.includes('credit_card'));
});

test('merge preserva modalidade nos turnos de nome/documento e aceita correção para cartão', async () => {
  const c = harness(await official()), prev = { ...base, payment_evidence: 'm0' };
  assert.equal(c.salesMergeState(prev, { customer_name: 'Maria de Souza' }).payment_mode, 'financing');
  assert.equal(c.salesMergeState(prev, { payment_mode: 'credit_card', payment_evidence: 'm1' }).payment_mode, 'credit_card');
});

test('nascimento ISO, brasileiro e compacto validados; data inválida rejeitada', async () => {
  const c = harness(await official());
  for (const date of ['1990-05-16', '16/05/1990', '16051990']) assert.equal(c.salesBirthDate(date), '1990-05-16');
  assert.equal(c.salesBirthDate('31/02/1990'), '');
});

test('parser de mídia reconhece data ISO identificada como nascimento e não produz CNH fictícia', async () => {
  const ctx = await official(), c = harness(ctx);
  c.turn.messages = [{ event_id: 'birth1', text: 'Meu nascimento: 1990-05-16' }];
  c.salesClassifyImages = async () => [];
  const rows = await c.salesReadMedia(ctx, [], null);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].extracted.birth_date, '1990-05-16');
  assert.equal(rows[0].extracted.cnh, '');
});

test('a única geração primária recebe política, pendências e schema corrigido', async () => {
  const ctx = structuredClone(await official()), c = harness(ctx);
  ctx.settings = { settings: { ...(ctx.settings?.settings || {}), ai_model: 'gemini-3.5-flash-lite', system_prompt: 'Test' } };
  let payload, calls = 0;
  const messages = [{ id: 'm0', direction: 'inbound', text: 'Quero financiar a Crosser' }, { id: 'm1', direction: 'inbound', text: 'Maria de Souza' }];
  c.turn.messages = [{ event_id: 'm1', text: 'Maria de Souza' }];
  Object.assign(c, {
    groundingHistory: () => messages, salesReferralForTurn: () => null, salesRecentCatalogContext: () => ({ products: [] }),
    salesCatalogChoice: () => ({ product: null }), salesCatalogSelectionProofs: () => new Map(), markUsage: () => {}, env: () => '',
    buildDateContext: () => ({ today: '2026-12-03' }), salesWhatsappPriceOnly: () => false,
  });
  const state = { ...c.salesEmptyState(), ...base, customer_name: 'Maria de Souza', name_verified: true, name_evidence: 'm1', product_id: product.id, product_evidence: 'm0', payment_evidence: 'm0' };
  const semantic = { ...c.salesSemanticFallback(), primary_intent: 'financing', confidence: 'high', ambiguities: [],
    conversation: { continues_previous_topic: true, changes_preference: false, requires_clarification: false } };
  c.httpJson = async (method, url, headers, body) => {
    calls++; payload = body;
    return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ action: 'reply', reason: 'none',
      reply: 'Qual é a sua data de nascimento?', state, semantic_intent: semantic,
      response_contract: { answers: [{ request_id: 'r1', excerpt: 'data de nascimento' }], requested_fields: ['birth_date'], facts: [],
        availability_asserted: false, assignment_confirmed: false, photo_sent: false },
      dialogue_plan: { requests: [{ id: 'r1', topic: 'financing' }], next_requirement: 'documents',
        memory: { trade_in_status: 'none', evidence_ids: [], vehicle_kind: 'unknown', vehicle_kind_evidence_ids: [] },
        human_requested: false, handoff_reason: 'none' } }) }] } }] };
  };
  const result = await c.salesGenerate(ctx, [], [product], [], { birth_date_received: false, identity_document_photo_received: false }, { state });
  assert.equal(calls, 1);
  assert.equal(result.state.payment_mode, 'financing');
  const facts = JSON.parse(payload.contents[0].parts[0].text).official_facts;
  assert.equal(facts.financing_collection.next_field, 'birth_date');
  assert.ok(payload.generationConfig.responseSchema.properties.state.required.includes('payment_mode'));
});

test('EXT bootstrap anuncia os documentos da configuração e bloqueia outro tenant', async () => {
  const boot = await genesisBootstrap();
  const module = boot.noria_client_policy.modules.financing_collection;
  assert.equal(module.require_full_name, true);
  assert.deepEqual([...module.required_documents], ['full_name', 'birth_date', 'identity_document_photo']);
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const ext = new AsyncFunction('$json', '$env', fs.readFileSync(path.resolve(__dirname, '../n8n/sources/genesis_extension.js'), 'utf8'));
  await assert.rejects(ext.call({}, { ...boot, tenant_slug: 'other', noria_dispatch_phase: 'bootstrap' },
    { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'offline-test' }), /TENANT_MISMATCH/);
});

test('roteamento persiste a pendência bancária mesmo se o plano disser none', async () => {
  const code = block('if (financingCollection.active && !financingCollection.ready', 'if (salesNaturalDialogue.responseContract(');
  const ctx = { financingCollection: await collection({ customer_name: 'Maria de Souza', name_verified: true }), naturalPlan: { next_requirement: 'none', needs_clarification: false, human_requested: false },
    pendingRequirement: '', tradeInOffer: null, tradeInInquiry: null, isLocationRequest: false, acceptedHumanOffer: false };
  vm.runInNewContext(code, ctx);
  assert.equal(ctx.pendingRequirement, 'documents');
  assert.equal(ctx.financingCollection.next_field, 'birth_date');
});

test('coleta completa encaminha para a etapa de financiamento sem depender de perguntas sobre produto', () => {
  const code = block('if (salesUsesStructuredDialogue() && financingCollection.ready && !afterSales', 'if (salesUsesStructuredDialogue() && generated.technical_error');
  const ctx = { salesUsesStructuredDialogue: () => true, financingCollection: { ready: true }, afterSales: false, priceDiscrepancy: false, customerDisposition: null,
    isLocationRequest: false, currentIntentAmbiguity: null, generated: { technical_error: null }, cfg: { stage_keys: { financing: 'sales_financing', human: 'sales_human' } },
    s: { financing: { temperature: 'cold' } }, stage: 'sales_qualifying', register: false, handoffReason: '', pendingRequirement: 'documents', optionalHumanOffer: null, followUpDisposition: '' };
  vm.runInNewContext(code, ctx);
  assert.equal(ctx.handoffReason, 'financing_review');
  assert.equal(ctx.stage, 'sales_financing');
  assert.equal(ctx.pendingRequirement, '');
  assert.equal(ctx.s.financing.review_status, 'ready_for_human');
});

// Desde eb59e32 a revalidação do produto roda só fora do diálogo estruturado; a Gênesis usa o
// estruturado e não revalida antes do encaminhamento (pendência do plano de 03/12, fase 2).
test('caminho legado: falha de revalidação do produto cancela o encaminhamento de financiamento', async () => {
  const code = block("if (!salesUsesStructuredDialogue() && (register || handoffReason === 'financing_review') && generated.product)", '// Genesis commercial state, stage, handoff');
  const ctx = { salesUsesStructuredDialogue: () => false, register: false, handoffReason: 'financing_review', generated: { product },
    salesInventory: async () => [{ ...product, price_cents: product.price_cents + 100000 }], context: {}, salesSemanticProductEligibility: () => ({ eligible: true }),
    cfg: { stage_keys: { qualifying: 'sales_qualifying' } }, stage: 'sales_financing', followUpDisposition: 'resolved', optionalHumanOffer: null,
    s: { financing: {} }, event: {}, reply: '' };
  await vm.runInNewContext('(async () => {' + code + '})()', ctx);
  assert.equal(ctx.handoffReason, '');
  assert.equal(ctx.stage, 'sales_qualifying');
  assert.equal(ctx.event.ai_error, 'PRODUCT_CHANGED');
  assert.equal(ctx.s.financing.review_status, 'product_revalidation_required');
});

test('mera menção a atendente ou frustração não força humano na Gênesis', () => {
  const declaration = block('const shouldEscalate =', 'if (shouldEscalate)') + '\nresult = shouldEscalate;';
  const run = (plan, explicit, isFrustrated) => {
    const ctx = { salesUsesStructuredDialogue: () => true, naturalPlan: { human_requested: plan }, acceptedHumanOffer: false,
      explicitCurrentHumanRequest: explicit, isFrustrated, result: null };
    vm.runInNewContext(declaration, ctx);
    return ctx.result;
  };
  for (const isFrustrated of [true, false]) assert.equal(run(false, false, isFrustrated), false);
  assert.equal(run(true, true, false), true);
});
