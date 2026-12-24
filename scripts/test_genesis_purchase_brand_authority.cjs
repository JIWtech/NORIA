// Restrições de compra usam a marca estruturada, não palavras da conversa ou aproximação lexical.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const code = fs.readFileSync(path.join(__dirname, '../n8n/sources/genesis_extension.js'), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const engine = new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', 'return { rejectedBrandOf };\n' + code);
const blocked = ['Peugeot', 'Citroen', 'Ford', 'Renault'];
async function rejected(vehicle, brands = blocked) {
  const ext = await engine.call({ helpers: {} }, {}, {}, {}, () => ({}));
  return ext.rejectedBrandOf(vehicle, brands);
}

test('marca mencionada em contexto não substitui a marca do veículo oferecido', async () => {
  assert.equal(await rejected({ brand: 'Chevrolet', model: 'Celta', raw_mention: 'Já tive um Ford; agora quero vender meu Celta' }), null);
});

test('marca estruturada configurada continua bloqueada independentemente do texto livre', async () => {
  assert.equal(await rejected({ brand: 'Ford', model: 'Fiesta', raw_mention: 'Quero comprar um Chevrolet depois' }), 'ford');
  assert.equal(await rejected({ brand: 'Citroën', model: 'C3' }), 'citroen');
});

test('sem marca estruturada não se inventa uma marca pelo modelo ou pela frase', async () => {
  assert.equal(await rejected({ brand: '', model: 'Fiesta', raw_mention: 'Tive Ford e Renault' }), null);
});

test('marca desconhecida não vira uma marca recusada por distância de edição', async () => {
  assert.equal(await rejected({ brand: 'Foro', model: 'Desconhecido' }), null);
});

test('configuração com marca composta é comparada como valor completo', async () => {
  assert.equal(await rejected({ brand: 'Marca Composta', model: 'Modelo' }, ['Marca Composta']), 'marca composta');
});

// ---------------------------------------------------------------- decisão comercial completa (sem rede)
const TENANT = '0b5e0000-0000-4000-8000-000000000001';
const TOKEN = '7c1f0a52-3b8e-4d6a-9f21-0a5b6c7d8e9f';
const settings = { whatsapp_processing_mode: 'conversation_core_v1', conversation_capability: 'sales_v1', tenant_id: TENANT,
  sales: { stage_keys: { appraisal: 'sales_appraisal' }, stages: { sales_appraisal: { allow_ai: false } } },
  sdr_rules: { hot_lead_percent: 30, minimum_purchase_year: 1995, rejected_purchase_brands: blocked },
  business_facts: { trade_in_policy: { accepted_subject_to_appraisal: true }, vehicle_appraisal: { remote: { photos_required: true, condition_description_required: true } } } };

// customer_vehicle no formato que o CORE entrega: classificação e evidência, sem marca, modelo nem ano. Os dados do
// veículo chegam em state.sell_vehicle.
async function decide(text, { purpose = 'none', state = {}, session = 'sessao-1', technicalError = '' } = {}) {
  const input = { noria_phase: 'commercial_decision', operation: 'commercial.decide', noria_extension: 'genesis', noria_contract_version: '2.0',
    tenant_id: TENANT, tenant_slug: 'wesley_automoveis', instance: 'inst', remoteJid: 'fixture@s.whatsapp.net', noria_verified_settings: settings,
    turn: { claimed: true, token: TOKEN, boundary_id: session, messages: [{ event_id: 'in-1', id: 'ext-1', text }] },
    noria_business_context: { session_id: session, request_id: 'in-1:' + TOKEN },
    ...(technicalError ? { generated: { technical_error: technicalError } } : {}),
    semantic_intent: { valid: true, primary_intent: purpose === 'none' ? 'other' : 'sale', secondary_intents: [], topics: ['other'],
      references: { evidence_ids: [], product_references: [], mentioned_product_ids: [] }, customer_disposition: { value: 'active', evidence_ids: [] },
      customer_vehicle: { purpose, evidence_ids: purpose === 'none' ? [] : ['in-1'], year_unknown: false, year_evidence_ids: [] } },
    dialogue_plan: { next_requirement: 'none', handoff_reason: 'none' },
    appraisal_evidence: { contract: 'noria_appraisal_evidence_v1', vehicle_photo_count: 0, description_reported: false, appraisal_channel: 'remote' },
    state: { intent: 'sell', transaction_mode: 'sell', ...state } };
  const out = await engineAll.call({ helpers: { httpRequest: async () => { throw new Error('sem rede'); } } }, input,
    { SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture' }, {}, () => ({}));
  assert.equal(out.json.commercial_decision_status, 'ok', out.json.commercial_decision_error);
  return out.json.commercial_decision;
}
const engineAll = new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', code);
const vehicleState = (brand, model, year, extra = {}) => ({ sell_vehicle: { brand, model, year, category: 'car', evidence_ids: ['in-0'] }, sell_brand: brand, sell_model: model, sell_year: year, ...extra });
const policyOf = decision => decision.operations.purchase_policy;
// O CORE grava commercial_state no lead e devolve o estado no turno seguinte, com a elegibilidade zerada.
const nextState = decision => ({ ...decision.commercial_state, sell_vehicle: { ...decision.commercial_state.sell_vehicle, eligibility: 'unknown', rejection_reason: '' } });

test('a frase da política sai só na primeira recusa da marca na sessão; depois a recusa continua valendo sem texto fixo', async () => {
  const first = await decide('Quero vender meu Peugeot 206 2008', { purpose: 'independent_sale', state: vehicleState('Peugeot', '206', 2008) });
  assert.equal(policyOf(first).reason, 'rejected_brand');
  assert.match(policyOf(first).informational_reply, /não compra Peugeot/);
  for (const [text, purpose] of [['Qual o endereço da loja?', 'none'], ['Mas ele está inteiro, compra vai', 'independent_sale']]) {
    const later = await decide(text, { purpose, state: nextState(first) });
    assert.equal(policyOf(later).reason, 'rejected_brand', 'a recusa continua: ' + text);
    assert.equal(policyOf(later).informational_reply, null, 'a resposta do Gemini passa: ' + text);
    assert.equal(later.handoff.required, false);
    assert.deepEqual(later.operations.independent_sale_appraisal.missing, [], 'nada é coletado para avaliação');
    assert.ok(!['sell_model', 'sell_year', 'sell_mileage', 'vehicle_photo', 'vehicle_description'].includes(later.commercial_state.pending_requirement));
  }
});

test('a recusa também vale em modo venda sem dado de troca no turno, e não vale para quem está comprando', async () => {
  const state = vehicleState('Ford', 'Ka', 2012);
  assert.equal(policyOf(await decide('Oi, tudo bem?', { state })).reason, 'rejected_brand');
  assert.equal(policyOf(await decide('Oi, tudo bem?', { state: { ...state, intent: 'buy', transaction_mode: 'buy' } })).reason, null);
});

test('outra marca, outro ano ou outra sessão é uma recusa nova e a política é dita de novo', async () => {
  const first = await decide('Quero vender meu Peugeot 206 2008', { purpose: 'independent_sale', state: vehicleState('Peugeot', '206', 2008) });
  const told = { purchase_refusals: first.commercial_state.purchase_refusals };
  const otherBrand = await decide('E meu Ford Ka?', { purpose: 'independent_sale', state: vehicleState('Ford', 'Ka', 2010, told) });
  assert.match(policyOf(otherBrand).informational_reply, /não compra Ford/);
  const oldYear = await decide('E meu Fusca 1980?', { purpose: 'independent_sale', state: vehicleState('Volkswagen', 'Fusca', 1980, told) });
  assert.match(policyOf(oldYear).informational_reply, /anteriores a 1995/);
  const sameYear = await decide('Ele está inteiro', { purpose: 'independent_sale', state: nextState(oldYear) });
  assert.deepEqual([policyOf(sameYear).reason, policyOf(sameYear).informational_reply], ['year_below_minimum', null]);
  const newSession = await decide('Oi, compra meu Peugeot?', { purpose: 'independent_sale', session: 'sessao-2', state: nextState(first) });
  assert.match(policyOf(newSession).informational_reply, /não compra Peugeot/);
});

test('turno que falhou não conta como política dita ao cliente', async () => {
  const failed = await decide('Quero vender meu Peugeot 206 2008', { purpose: 'independent_sale', state: vehicleState('Peugeot', '206', 2008), technicalError: 'GEMINI_UNAVAILABLE' });
  const later = await decide('Oi?', { purpose: 'independent_sale', state: nextState(failed) });
  assert.match(policyOf(later).informational_reply, /não compra Peugeot/);
});

test('o motivo da recusa chega ao Gemini e ao auditor: estado do lead, instruções e fact_ledger', async () => {
  const first = await decide('Quero vender meu Peugeot 206 2008', { purpose: 'independent_sale', state: vehicleState('Peugeot', '206', 2008) });
  const saved = first.commercial_state;
  assert.deepEqual([saved.sell_vehicle.eligibility, saved.sell_vehicle.rejection_reason], ['rejected', 'rejected_brand']);
  const core = await coreFunctions(['salesLeadStateForPrompt', 'salesDialogueFactLedger', 'salesSanitizeSemanticState']);
  const prompted = core.salesLeadStateForPrompt(saved, []);
  assert.deepEqual(JSON.parse(JSON.stringify(prompted.purchase_refusals)), [{ session_id: 'sessao-1', reason: 'rejected_brand', value: 'Peugeot' }]);
  const ledger = core.salesDialogueFactLedger({ tenant: { id: TENANT }, settings: { settings } }, null, saved, {}, {}, []);
  assert.equal(ledger.facts.find(fact => fact.id === 'reported.customer_vehicle.rejection_reason')?.value, 'rejected_brand');
  assert.equal(core.salesSanitizeSemanticState(saved, []).purchase_refusals.length, 1, 'o modelo não apaga o que a EXT já disse');
  const instructions = await new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', 'return genesisDialogueInstructions();\n' + code)
    .call({ helpers: {} }, {}, {}, {}, () => ({}));
  assert.ok(instructions.some(line => line.includes('current_lead_state.purchase_refusals')));
});

test('veículo do cliente vem do estado validado, não de números soltos no texto', async () => {
  for (const text of ['Tenho ele desde 2015 e está bem conservado', 'Meu primo comprou um 2020 aí']) {
    const decision = await decide(text, { purpose: 'independent_sale', state: vehicleState('Peugeot', '206', 2008) });
    assert.deepEqual([decision.commercial_state.sell_vehicle.brand, decision.commercial_state.sell_vehicle.year, decision.commercial_state.sell_year], ['Peugeot', 2008, 2008], text);
    assert.equal(policyOf(decision).reason, 'rejected_brand', text);
  }
  const unknownYear = await decide('Comprei ele em 2015', { purpose: 'independent_sale', state: vehicleState('Chevrolet', 'Celta', null) });
  assert.ok(unknownYear.operations.independent_sale_appraisal.missing.includes('sell_year'), 'o ano da compra não é o ano do veículo');
});

async function coreFunctions(names) {
  const source = fs.readFileSync(path.join(__dirname, '../n8n/code/whatsapp_conversation_core.generated.js'), 'utf8');
  const hook = /try \{\r?\n\s*const turnResult = await runTurn\(\);/.exec(source);
  return new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', source.replace(hook[0], 'turn = { messages: [] };\nreturn { ' + names.join(',') + ' };\n' + hook[0])).call(
    { helpers: { httpRequest: async () => { throw new Error('sem rede'); } } },
    { tenant_slug: 'wesley_automoveis', tenant_id: TENANT, instance: 'inst', remoteJid: 'fixture@s.whatsapp.net' }, {}, {}, () => ({}));
}
