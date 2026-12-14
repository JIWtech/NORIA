import test from 'node:test';
import assert from 'node:assert/strict';
import { isQualifiedLeadEvent } from '../../src/services/kanban/cardRouting.js';
import { eventsToConversations } from '../../src/services/conversations/eventsToConversations.js';
import { applyIncomingEventToConversations } from '../../src/services/conversations/applyIncomingEvent.js';
import { getDashboardMetricsData } from '../../src/features/dashboard/utils/activityData.js';

// Lead qualificado (regra geral de todos os tenants): a conversa chegou a "Aguardando humano", tem sinal para
// verificar ou já passou os dados de um pedido. Continua contando depois que a equipe assume ou finaliza.
const base = { tenant_slug: 't1', channel_type: 'whatsapp', external_conversation_id: '5521999990001@s.whatsapp.net' };
const event = (id, minute, fields) => ({
  ...base, id, created_at: `2026-12-14T13:${String(minute).padStart(2, '0')}:00Z`, raw_payload: {}, ...fields,
});
const inbound = (id, minute, fields = {}) => event(id, minute, {
  direction: 'inbound', sender_type: 'contact', service: 'geral', stage: 'Conversas IA', message_text: 'oi', ...fields,
});
const aiReply = (id, minute, fields = {}) => event(id, minute, {
  direction: 'outbound', sender_type: 'assistant', service: 'geral', stage: 'Conversas IA', ai_provider: 'gemini',
  delivery_status: 'sent', message_text: 'Olá!', ...fields,
});

test('a IA passar a conversa para a equipe qualifica o lead', () => {
  assert.equal(isQualifiedLeadEvent(aiReply('h', 1, { service: 'atendimento_humano', stage: 'Atendimento humano', handoff: true })), true);
  assert.equal(isQualifiedLeadEvent(aiReply('r', 1, { service: 'handoff_requested', stage: 'Atendimento humano' })), true);
  assert.equal(isQualifiedLeadEvent(event('k', 1, { direction: 'outbound', sender_type: 'system', service: 'kanban_move',
    raw_payload: { kanban_transition: { to_column: 'aguardando_humano' } } })), true);
});

test('sinal para verificar qualifica o lead', () => {
  assert.equal(isQualifiedLeadEvent(inbound('s1', 1, { service: 'pagamento_sinal', stage: 'Verificar Sinal', ai_provider: 'payment_signal' })), true);
  assert.equal(isQualifiedLeadEvent(inbound('s2', 1, { raw_payload: { payment_signal: { amount: 20 } } })), true);
});

test('dados do pedido coletados qualificam o lead', () => {
  assert.equal(isQualifiedLeadEvent(aiReply('p1', 1, { service: 'agendamento_pendente', stage: 'Aguardando confirmação' })), true);
  assert.equal(isQualifiedLeadEvent(aiReply('p2', 1, { service: 'agendamento', stage: 'Aguardando sinal' })), true);
  assert.equal(isQualifiedLeadEvent(event('p3', 1, { direction: 'outbound', sender_type: 'system',
    service: 'appointment_request_confirmed', stage: 'Agendamento confirmado', ai_provider: 'operator_confirmation' })), true);
});

test('conversa comum, equipe respondendo por conta própria e contato ignorado não qualificam', () => {
  assert.equal(isQualifiedLeadEvent(aiReply('a', 1)), false);
  assert.equal(isQualifiedLeadEvent(inbound('b', 1)), false);
  // A equipe começou a conversa: a mensagem da cliente chega travada no humano, sem a IA ter passado a conversa.
  assert.equal(isQualifiedLeadEvent(inbound('c', 1, { service: 'manual_reply', stage: 'Atendimento humano', handoff: true, ai_provider: 'human_lock' })), false);
  assert.equal(isQualifiedLeadEvent(event('d', 1, { direction: 'outbound', sender_type: 'agent', service: 'manual_reply', ai_provider: 'human_operator' })), false);
  assert.equal(isQualifiedLeadEvent(inbound('e', 1, { service: 'contact_excluded', stage: 'Atendimento humano', handoff: true, ai_provider: 'contact_exclusion' })), false);
  assert.equal(isQualifiedLeadEvent(event('f', 1, { direction: 'outbound', sender_type: 'system', service: 'technical_error', stage: 'Erro técnico', ai_provider: 'core_error' })), false);
  assert.equal(isQualifiedLeadEvent(null), false);
});

test('o lead continua qualificado depois que a equipe assume e finaliza', () => {
  const events = [
    inbound('1', 0),
    aiReply('2', 1, { service: 'atendimento_humano', stage: 'Atendimento humano', handoff: true }),
    event('3', 2, { direction: 'outbound', sender_type: 'agent', service: 'manual_reply', ai_provider: 'human_operator', message_text: 'Oi, sou da equipe' }),
    event('4', 3, { direction: 'outbound', sender_type: 'system', service: 'conversation_closed', stage: 'Finalizado', ai_provider: 'conversation_closed' }),
  ];
  const [conversation] = eventsToConversations(events, 't1');
  assert.equal(conversation.qualifiedLead, true);

  const [plain] = eventsToConversations([inbound('9', 0), aiReply('10', 1)], 't1');
  assert.equal(plain.qualifiedLead, false);
});

test('o tempo real qualifica a conversa assim que a IA passa para a equipe', () => {
  const conversations = eventsToConversations([inbound('1', 0), aiReply('2', 1)], 't1');
  assert.equal(conversations[0].qualifiedLead, false);
  const updated = applyIncomingEventToConversations(conversations,
    aiReply('3', 2, { service: 'atendimento_humano', stage: 'Atendimento humano', handoff: true }), 't1');
  assert.equal(updated[0].qualifiedLead, true);
});

test('o card do Dashboard conta os leads qualificados do dia', () => {
  const now = new Date('2026-12-14T15:00:00Z');
  const handedOff = eventsToConversations([inbound('1', 0), aiReply('2', 1, { service: 'atendimento_humano', stage: 'Atendimento humano', handoff: true })], 't1');
  const other = eventsToConversations([
    inbound('5', 4, { external_conversation_id: '5521999990002@s.whatsapp.net' }),
    aiReply('6', 5, { external_conversation_id: '5521999990002@s.whatsapp.net' }),
  ], 't1');
  const metrics = getDashboardMetricsData([...handedOff, ...other], now);
  assert.equal(metrics.conversationsToday, 2);
  assert.equal(metrics.qualifiedLeads, 1);
});
