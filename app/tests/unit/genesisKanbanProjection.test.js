// Projeção dos leads da Gênesis nas colunas comerciais do Kanban.
// Veio de scripts/test_financing_silence_kanban.cjs (TEST 6), que ficava fora do npm test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { GENESIS_SALES_STAGE_KEYS, GENESIS_SALES_STAGE_DEFAULT_NAMES } from '../../src/services/kanban/commercialStages.js';
import { resolveTenantKanbanStage, salesFinancingSummary } from '../../src/services/kanban/eventsToKanban.js';

const GENESIS = 'wesley_automoveis';

test('as 11 colunas comerciais da Gênesis são reconhecidas e têm nome padrão', () => {
  const columns = ['sales_new', 'sales_qualifying', 'sales_hot', 'sales_human', 'sales_appraisal', 'sales_financing',
    'sales_closed', 'sales_after_sales', 'follow_ups', 'sales_warm', 'sales_cold'];
  for (const column of columns) {
    assert.ok(GENESIS_SALES_STAGE_KEYS.has(column), column);
    assert.ok(GENESIS_SALES_STAGE_DEFAULT_NAMES[column], column);
  }
});

test('etapa persistida de morno e frio vai para a própria coluna', () => {
  assert.deepEqual(resolveTenantKanbanStage({ tenantSlug: GENESIS, salesLead: { stage_key: 'sales_warm', state: { temperature: 'warm' } }, event: { stage: 'Leads Mornos' } }), ['sales_warm']);
  assert.deepEqual(resolveTenantKanbanStage({ tenantSlug: GENESIS, salesLead: { stage_key: 'sales_cold', state: { temperature: 'cold' } }, event: { stage: 'Leads Frios' } }), ['sales_cold']);
});

test('financiamento pronto para a equipe vai para a fila de financiamento', () => {
  const salesLead = { stage_key: 'sales_qualifying', state: { payment_mode: 'financing', financing: { review_status: 'ready_for_human', temperature: 'hot' } } };
  assert.deepEqual(resolveTenantKanbanStage({ tenantSlug: GENESIS, salesLead, event: { stage: 'IA - Qualificacao automotiva' } }), ['sales_financing']);
});

test('lead com a equipe ou fechado mantém a etapa', () => {
  assert.deepEqual(resolveTenantKanbanStage({ tenantSlug: GENESIS, salesLead: { stage_key: 'sales_human', ai_locked: true }, event: { stage: 'Atendimento humano' } }), ['sales_human']);
  assert.deepEqual(resolveTenantKanbanStage({ tenantSlug: GENESIS, salesLead: { stage_key: 'sales_closed', ai_locked: true }, event: { stage: 'Negócio fechado' } }), ['sales_closed']);
});

test('subtítulo de financiamento para lead anterior à migração 028', () => {
  const summary = salesFinancingSummary({ deposit_cents: 1500000, state: { payment_mode: 'financing', temperature: 'warm' } }, GENESIS);
  assert.match(summary, /Financiamento/);
  assert.match(summary, /Morno/);
  assert.match(summary, /15\.000,00/);
});
