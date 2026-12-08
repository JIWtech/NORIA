// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Lê do motor: tenantBusinessRules.
// O protocolo identifica capacidades e contratos da extensão, nunca nomes de clientes.
function salesUsesStructuredDialogue() {
  return tenantBusinessRules.modules?.dialogue?.contract === 'noria_sales_dialogue_v1';
}
function salesCommercialContract() {
  return tenantBusinessRules.modules?.commercial_contract || {};
}
// Versões de decisão comercial que ESTE motor implementa. A EXT declara a sua; o CORE só aceita uma
// versão listada aqui, para que CORE e EXT publicados em versões incompatíveis sejam recusados.
const SUPPORTED_COMMERCIAL_CONTRACTS = Object.freeze({ noria_commercial_decision_v1: Object.freeze(['2.0']) });
function salesSupportedContractVersion() {
  const declared = salesCommercialContract();
  const versions = SUPPORTED_COMMERCIAL_CONTRACTS[declared.contract];
  return Array.isArray(versions) && typeof declared.version === 'string' && versions.includes(declared.version) ? declared.version : '';
}
// Orçamento da resposta fundamentada declarado pela EXT; sem declaração, o padrão do motor.
function salesGroundedMaxOutputTokens() {
  const value = tenantBusinessRules.modules?.dialogue?.grounded_max_output_tokens;
  return Number.isInteger(value) && value >= 1024 && value <= 8192 ? value : 2048;
}
// Textos de redação declarados pela EXT; o CORE só tem o padrão genérico.
function salesDialogueCopy(key, fallback) {
  const value = tenantBusinessRules.modules?.dialogue?.copy?.[key];
  return typeof value === 'string' && value.trim() ? value : fallback;
}
function hasRevisionedServiceTextsContract() {
  const modules = tenantBusinessRules.modules;
  return typeof modules?.approved_service_texts === 'boolean'
    && modules.messages !== null && typeof modules.messages === 'object' && !Array.isArray(modules.messages);
}
