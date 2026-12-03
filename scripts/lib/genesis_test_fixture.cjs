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

// Veículo anunciado e ofertável, como o catálogo devolve.
const GENESIS_PRODUCT = Object.freeze({
  id: 'yamaha|crosser|2023|', brand: 'Yamaha', model: 'Crosser', name: 'Yamaha Crosser', year: 2023,
  status: 'announced', offerable: true, price_cents: 1800000,
});

module.exports = { TENANT_ID, TENANT_SLUG, genesisSettings, genesisBootstrap, genesisCoreContext, GENESIS_PRODUCT };
