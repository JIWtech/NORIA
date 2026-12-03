import { canonicalKanbanKey } from './kanbanHelpers.js';

// Etapas comerciais cujo card pode ficar em Follow Ups. É a mesma regra de
// public.magia_sales_followup_eligible (supabase/migrations/20261024143922_sales_followup_configured_stages.sql):
// recebem follow-up as etapas initial, qualifying, warm e cold de sales.stage_keys que tenham
// sales.stages[etapa].allow_ai = true. A configuração do tenant decide; o painel não mantém lista própria.
const FOLLOW_UP_STAGE_ROLES = ['initial', 'qualifying', 'warm', 'cold'];
const NO_STAGES = Object.freeze(new Set());

// Aceita o jsonb `tenant_settings.settings` ou a linha que o contém (`{ settings }`).
function salesSettings(tenantSettings) {
  const settings = tenantSettings?.sales ? tenantSettings : tenantSettings?.settings;
  return settings?.sales && typeof settings.sales === 'object' ? settings.sales : {};
}

// Sem configuração carregada, nenhuma etapa é elegível: o banco também não envia follow-up nesse caso.
export function followUpStageKeys(tenantSettings) {
  const { stage_keys: keys, stages } = salesSettings(tenantSettings);
  if (!keys || !stages) return NO_STAGES;
  return new Set(FOLLOW_UP_STAGE_ROLES
    .map((role) => keys[role])
    .filter((key) => typeof key === 'string' && key && stages[key]?.allow_ai === true)
    .map(canonicalKanbanKey));
}

// Card sem etapa comercial conhecida continua elegível, como antes: o follow-up já foi enviado.
export function isFollowUpEligibleStage(stage, eligibleStages = NO_STAGES) {
  return !stage || eligibleStages.has(canonicalKanbanKey(stage));
}
