import test from 'node:test';
import assert from 'node:assert/strict';
import { applyIncomingEventToKanban, eventsToKanban } from '../../src/dataService.js';

// O painel precisa seguir a mesma regra de public.magia_sales_followup_eligible
// (supabase/migrations/20261024143922_sales_followup_configured_stages.sql): recebem follow-up as
// etapas initial, qualifying, warm e cold de sales.stage_keys que tenham sales.stages[etapa].allow_ai = true.
// Recorte das configurações da Gênesis em produção (conferido em 03/12/2026).
const genesisSettings = {
  sales: {
    stage_keys: {
      initial: 'sales_new', qualifying: 'sales_qualifying', warm: 'sales_warm', cold: 'sales_cold',
      hot: 'sales_hot', human: 'sales_human', financing: 'sales_financing',
    },
    stages: {
      sales_new: { allow_ai: true }, sales_qualifying: { allow_ai: true }, sales_warm: { allow_ai: true },
      sales_cold: { allow_ai: true }, sales_hot: { allow_ai: false }, sales_human: { allow_ai: false },
      sales_financing: { allow_ai: false },
    },
  },
};

const columns = [
  ['sales_new', 'Novos contatos'], ['sales_qualifying', 'Qualificação IA'], ['sales_warm', 'Leads mornos'],
  ['sales_cold', 'Leads frios'], ['sales_hot', 'Leads quentes'], ['sales_human', 'Atendimento humano'],
  ['follow_ups', 'Follow Ups'],
].map(([key, name], position) => ({ id: key, name, automation_key: key, position }));

const chat = '5511988887777@s.whatsapp.net';
const now = Date.now();
const at = (hoursAgo) => new Date(now - hoursAgo * 3600_000).toISOString();
const event = (overrides) => ({
  tenant_slug: 'wesley_automoveis', channel_type: 'whatsapp', external_conversation_id: chat, contact_name: 'Cliente',
  direction: 'inbound', sender_type: 'contact', service: 'sales_qualification', message_text: 'Oi', handoff: false,
  raw_payload: {}, ...overrides,
});
const inbound = event({ id: 'in-1', stage: 'sales_qualifying', created_at: at(30) });
const reply = event({ id: 'out-1', direction: 'outbound', sender_type: 'assistant', message_text: 'Posso ajudar?', stage: 'sales_qualifying', created_at: at(29) });
const followUp = event({ id: 'fu-1', direction: 'outbound', sender_type: 'assistant', service: 'follow_up', message_text: 'Ainda tem interesse?', stage: 'Follow-up 24h', created_at: at(1) });
const lead = (stage) => [{ id: 'lead-1', channel_type: 'whatsapp', chat_id: chat, stage_key: stage, revision: 3, ai_locked: false }];
const board = (events, stage) => eventsToKanban(events, 'wesley_automoveis', [], { columns }, [], lead(stage), [], genesisSettings);
const columnOf = (cols) => cols.find((column) => column.cards.length)?.automationKey;

for (const stage of ['sales_new', 'sales_qualifying', 'sales_warm', 'sales_cold']) {
  test(`carga: lead em ${stage} com follow-up enviado aparece em Follow Ups`, () => {
    assert.equal(columnOf(board([inbound, reply, followUp], stage)), 'follow_ups');
  });
  test(`tempo real: follow-up de lead em ${stage} leva o card para Follow Ups`, () => {
    const before = board([inbound, reply], stage);
    assert.equal(columnOf(before), stage);
    assert.equal(columnOf(applyIncomingEventToKanban(before, followUp, 'wesley_automoveis', [], { tenantSettings: genesisSettings })), 'follow_ups');
  });
}

test('carga: lead quente fica na própria etapa, que não recebe follow-up (allow_ai = false)', () => {
  assert.equal(columnOf(board([inbound, reply, followUp], 'sales_hot')), 'sales_hot');
});

test('tempo real: lead quente fica na própria etapa', () => {
  const before = board([inbound, reply], 'sales_hot');
  assert.equal(columnOf(applyIncomingEventToKanban(before, followUp, 'wesley_automoveis', [], { tenantSettings: genesisSettings })), 'sales_hot');
});

test('tempo real: resposta do cliente tira o card de Follow Ups e devolve à etapa do lead', () => {
  const settings = { tenantSettings: genesisSettings };
  const inFollowUp = applyIncomingEventToKanban(board([inbound, reply], 'sales_warm'), followUp, 'wesley_automoveis', [], settings);
  assert.equal(columnOf(inFollowUp), 'follow_ups');
  const answer = event({ id: 'in-2', stage: '', message_text: 'Tenho sim', created_at: new Date(now).toISOString() });
  assert.equal(columnOf(applyIncomingEventToKanban(inFollowUp, answer, 'wesley_automoveis', [], settings)), 'sales_warm');
});

test('etapa com allow_ai desligado sai do Follow Ups mesmo sendo uma das etapas de follow-up', () => {
  const settings = structuredClone(genesisSettings);
  settings.sales.stages.sales_cold.allow_ai = false;
  const cols = eventsToKanban([inbound, reply, followUp], 'wesley_automoveis', [], { columns }, [], lead('sales_cold'), [], settings);
  assert.equal(columnOf(cols), 'sales_cold');
});
