'use strict';
// Fixture canônica da Gênesis para testes do motor.
// As configurações espelham tenant_settings de produção (conferido em 03/12/2026) e a política comercial
// sai do mesmo caminho que produção usa: identidade do tenant -> bootstrap da EXT. Assim, quando o
// contrato mudar, os testes de financiamento quebram aqui, num ponto só, em vez de divergirem em silêncio.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const TENANT_SLUG = 'wesley_automoveis';
const OFFLINE_ENV = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'offline-test' };

const BASE_SETTINGS = Object.freeze({
  whatsapp_processing_mode: 'conversation_core_v1',
  conversation_capability: 'sales_v1',
  sales: {
    hot_lead_rule: 'deposit_30_and_financing_documents_v1',
    collect_documents: true,
    required_financing_documents: ['full_name', 'birth_date', 'identity_document_photo'],
  },
  sdr_rules: {
    hot_lead_percent: 30,
    minimum_purchase_year: 1995,
    rejected_purchase_brands: ['Peugeot', 'Citroen', 'Ford', 'Renault'],
    preferred_purchase_models: ['Uno', 'Palio', 'Gol', 'Corsa', 'Celta'],
    warranty_response: 'human_review_required',
    document_processing: 'private_ocr_human_review',
  },
  business_facts: {
    financing: {
      offered_by_business: true,
      required_information: {
        full_name: { required: true },
        birth_date: { required: true },
        identity_document_photo: { required: true, one_of: ['cnh', 'cpf'], format: 'photo' },
      },
    },
  },
});

// Cópia independente das configurações; `change` ajusta a cópia para o cenário do teste.
function genesisSettings(change) {
  const settings = structuredClone(BASE_SETTINGS);
  if (typeof change === 'function') change(settings);
  return settings;
}

function readSource(file) {
  return fs.readFileSync(path.join(root, file), 'utf8');
}

function offlineRequest(settings) {
  return async ({ url }) => {
    if (url.includes('tenants?')) return [{ id: TENANT_ID, slug: TENANT_SLUG, status: 'active' }];
    if (url.includes('tenant_settings?')) return [{ ...settings }];
    if (url.includes('channels?')) return [{ external_id: 'genesis-instance', status: 'active' }];
    throw new Error('requisição inesperada no teste: ' + url);
  };
}

// Roda identidade + bootstrap da EXT sem rede e devolve o json do bootstrap
// (noria_business_context, noria_client_policy e noria_verified_settings).
async function genesisBootstrap(settings = genesisSettings()) {
  const identity = await new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', readSource('n8n/sources/genesis_tenant_identity.js')).call(
    { helpers: { httpRequest: offlineRequest(settings) } },
    { tenant_id: TENANT_ID, tenant_slug: TENANT_SLUG, noria_extension: 'genesis', noria_contract_version: '2.0',
      instance: 'genesis-instance', remoteJid: '5511999999999@s.whatsapp.net' },
    OFFLINE_ENV, {}, () => ({})
  );
  const verified = identity.json.noria_verified_settings;
  const result = await new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', readSource('n8n/sources/genesis_extension.js')).call(
    { helpers: { httpRequest: async () => { throw new Error('o bootstrap não deve ler o banco de novo'); } } },
    { tenant_id: TENANT_ID, tenant_slug: TENANT_SLUG, noria_extension: 'genesis', noria_verified_settings: verified, noria_dispatch_phase: 'bootstrap' },
    OFFLINE_ENV, {}, () => ({})
  );
  return result.json;
}

// Contexto do turno como o CORE o recebe: política da EXT mais as configurações verificadas.
async function genesisCoreContext(settings = genesisSettings()) {
  const boot = await genesisBootstrap(settings);
  return {
    noria_business_context: boot.noria_business_context,
    noria_client_policy: boot.noria_client_policy,
    settings: boot.noria_verified_settings,
  };
}

// ---------------------------------------------------------------- turno completo, pelo caminho publicado
// EXT (bootstrap) -> EXT (turno) -> CORE (prepare) -> EXT (commercial.decide) -> CORE (finalize).
// Os testes não chamam mais o CORE em fase única: a decisão comercial é da EXT.
const LIFECYCLE = 'noria_turn_lifecycle_v1';

// Linha do estoque como a EXT lê do Supabase, a partir do estoque de referência do cliente.
function inventoryRow(vehicle, index) {
  const now = new Date().toISOString();
  return { vehicle_id: vehicle.id, sheet_row: index + 2, brand: vehicle.brand, model: vehicle.model, model_year: vehicle.year,
    color: vehicle.color || null, mileage_km: vehicle.km ?? null, fuel: vehicle.fuel || null, category: vehicle.category || null,
    status: vehicle.status || 'Anunciado', price_cents: vehicle.price_cents, previous_price_cents: null, availability_confirmed: true,
    price_source: 'sheet', observations: vehicle.observations || null, source_observed_at: now, synced_at: now, updated_at: now };
}

// Respostas da infraestrutura comuns a todos os turnos; o que não estiver aqui segue para o `request` do teste.
function lifecycleResponse(table, body) {
  if (table === 'magia_turn_lifecycle_status') return { ready: true, contract: LIFECYCLE };
  if (table === 'magia_turn_suppression_status') return { contract: LIFECYCLE, evidence: {} };
  if (table === 'magia_gemini_reserve') return { allowed: true };
  if (table === 'magia_gemini_release' || table === 'magia_gemini_commit') return {};
  if (table === 'conversation_turn_queue' || table === 'conversation_turn_delivery_attempts') return [];
  if (table === 'magia_fail_turn') return { finished: true, contract: LIFECYCLE, outcome: 'review' };
  if (table === 'magia_finish_turn') return { finished: true, contract: LIFECYCLE, outcome: body?.p_outcome };
  return undefined;
}

// Completa a resposta simulada do Gemini com os campos que o contrato atual exige; o que o teste declarou prevalece.
function currentModelResponse(raw) {
  const part = raw?.candidates?.[0]?.content?.parts?.[0];
  let body;
  try { body = JSON.parse(part?.text); } catch { return raw; }
  if (!body?.response_contract) return raw;
  body.response_contract = { fact_evidence_mode: 'standard', handoff_announced: false, ...body.response_contract,
    facts: (body.response_contract.facts || []).map(fact => ({ source_product_id: '', ...fact })) };
  const intent = body.semantic_intent || {};
  const evidence = { evidence_ids: [] };
  body.semantic_intent = { primary_intent: 'other', secondary_intents: [], topics: [], ambiguities: [], confidence: 'high', ...intent,
    customer_disposition: { value: 'active', ...evidence, ...intent.customer_disposition },
    catalog: { requested: false, category: 'unspecified', price_min_cents: null, price_max_cents: null, preferences: [],
      exclusions: [], ...evidence, ...intent.catalog },
    customer_vehicle: { purpose: 'none', ...evidence, ...intent.customer_vehicle },
    references: { previous_catalog: false, selected_ordinal: null, mentioned_product_ids: [], ...evidence, ...intent.references },
    conversation: { continues_previous_topic: false, changes_preference: false, requires_clarification: false, ...intent.conversation } };
  return { ...raw, candidates: [{ ...raw.candidates[0], content: { parts: [{ text: JSON.stringify(body) }] } }] };
}

// Segunda chamada do turno: a auditoria independente dos fatos da resposta. O simulador a trata como conversa sem fato novo;
// uma afirmação declarada em `facts` continua recusada, porque exige prova.
function factAuditRequest(body) {
  try {
    const payload = JSON.parse(body.contents[0].parts[0].text);
    return typeof payload.scope_key === 'string' && typeof payload.reply === 'string' ? payload : null;
  } catch { return null; }
}

async function runGenesisTurn({ ingress, env, request, inventory }) {
  const variables = { ...env, NORIA_INGRESS_FORWARD_TOKEN_WESLEY_AUTOMOVEIS: 'offline-test' };
  const execute = (code, input) => new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', code)
    .call({ helpers: { httpRequest: routed } }, input, variables, {}, () => ({})).then(result => result.json);
  const routed = async options => {
    const table = new URL(options.url).pathname.split('/').at(-1);
    if (table === 'magia_claim_turn') return { contract: LIFECYCLE, ...ingress.noria_preclaimed_turn };
    if (table === 'genesis_inventory_vehicles') return inventory.map(inventoryRow);
    if (table === 'genesis_inventory_vehicle_images') return [];
    const common = lifecycleResponse(table, options.body);
    if (common !== undefined) return common;
    const audit = options.url.includes(':generateContent') ? factAuditRequest(options.body) : null;
    if (audit) return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({
      scope_key: audit.scope_key, complete: true, segments: [{ text: audit.reply, kind: 'non_factual', evidence: [] }] }) }] } }] };
    const response = await request(options);
    if (options.url.includes(':generateContent')) return currentModelResponse(response);
    return /^magia_(?:commit_turn|begin_turn_delivery|confirm_turn_delivery)$/.test(table)
      ? { dispatch_allowed: true, contract: LIFECYCLE, ...response } : response;
  };
  const extension = readSource('n8n/sources/genesis_extension.js');
  const core = phase => `const NORIA_NODE_PHASE = '${phase}';\n` + readSource('n8n/sources/noria_core.js');
  // As configurações são as que o teste devolve em tenant_settings, como em produção.
  const [{ settings }] = await request({ method: 'GET', url: env.SUPABASE_URL + '/rest/v1/tenant_settings' });
  const verified = { tenant_id: ingress.tenant_id, ...settings };
  const { noria_preclaimed_turn: _claimedByDispatch, ...received } = ingress;
  const boot = await execute(extension, { ...received, noria_extension: 'genesis', noria_contract_version: '2.0',
    noria_verified_settings: verified, noria_dispatch_phase: 'bootstrap' });
  const claimed = await execute(readSource('n8n/sources/genesis_turn_dispatch.js'), boot);
  const dispatched = await execute(extension, claimed);
  const prepared = await execute(core('prepare'), dispatched);
  if (prepared.noria_terminal === true || prepared.ok === false) return prepared;
  const decided = await execute(extension, { ...prepared, noria_verified_settings: verified });
  return execute(core('finalize'), decided);
}

// Veículo anunciado e ofertável, como o catálogo devolve.
const GENESIS_PRODUCT = Object.freeze({
  id: 'yamaha|crosser|2023|', brand: 'Yamaha', model: 'Crosser', name: 'Yamaha Crosser', year: 2023,
  status: 'announced', offerable: true, price_cents: 1800000,
});

module.exports = { TENANT_ID, TENANT_SLUG, genesisSettings, genesisBootstrap, genesisCoreContext, runGenesisTurn, GENESIS_PRODUCT };
