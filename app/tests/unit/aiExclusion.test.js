import test from 'node:test';
import assert from 'node:assert/strict';
import { AI_EXCLUDED_LABEL, applyAiExclusion, applyAiExclusionToColumns, loadAiExcludedChats } from '../../src/services/contacts/aiExclusion.js';
import { buildLoadedClientData } from '../../src/services/clientData/clientDataTransforms.js';
import { applyIncomingEventToConversations } from '../../src/services/conversations/applyIncomingEvent.js';
import { applyIncomingEventToKanban } from '../../src/services/kanban/applyIncomingEvent.js';
import { resolveConversationHeaderOwner } from '../../src/services/conversations/conversationPresentation.js';
import { deriveConversationPresentationState } from '../../src/features/conversations/utils/chatTimelineHelpers.js';
import { conversationListTags } from '../../src/features/conversations/utils/conversationListTags.js';
import { kanbanCardLabels } from '../../src/services/kanban/kanbanCardReason.js';

const excludedChat = '5521999998888@s.whatsapp.net';
const otherChat = '5521977776666@s.whatsapp.net';

function rpcClient(responses) {
  const calls = [];
  return {
    calls,
    async rpc(name, args) {
      calls.push([name, args]);
      return responses.shift() || { data: [], error: null };
    },
  };
}

function aiEvent(chat, id, at, extra = {}) {
  return {
    id, tenant_slug: 'ic_salon', tenant_id: 'tenant-a', channel_type: 'whatsapp', external_conversation_id: chat,
    direction: 'outbound', sender_type: 'assistant', stage: 'Conversas IA', handoff: false, service: 'geral',
    ai_provider: 'gemini', message_text: 'Posso ajudar?', delivery_status: 'sent', raw_payload: {}, created_at: at, ...extra,
  };
}

function inboundEvent(chat, id, at) {
  return {
    id, tenant_slug: 'ic_salon', tenant_id: 'tenant-a', channel_type: 'whatsapp', external_conversation_id: chat,
    direction: 'inbound', sender_type: 'contact', stage: 'Conversas IA', handoff: false, service: 'geral',
    message_text: 'oi', raw_payload: {}, created_at: at,
  };
}

function loadedData(aiExcludedChats) {
  const events = [
    aiEvent(excludedChat, 'e2', '2026-12-03T22:01:00Z'),
    inboundEvent(excludedChat, 'e1', '2026-12-03T22:00:00Z'),
    aiEvent(otherChat, 'o2', '2026-12-03T21:01:00Z'),
    inboundEvent(otherChat, 'o1', '2026-12-03T21:00:00Z'),
  ];
  return buildLoadedClientData({
    fallback: {}, tenantId: 'tenant-a', enabledChannels: ['whatsapp'], activeTenantSlug: 'ic_salon', userId: 'user-a', events,
    appointments: [], broadcastContacts: [], broadcastCampaigns: [], conversationReads: [], teamAgents: [], kanbanConfig: null,
    followUpJobs: [], salesLeads: [], tenantSettings: { contact_exclusion_enabled: true }, aiExcludedChats,
  });
}

const byChat = (items, chat) => items.find((item) => item.externalConversationId === chat);
const allCards = (columns) => columns.flatMap((column) => column.cards || []);

test('loadAiExcludedChats só consulta tenants com a exclusão ligada', async () => {
  const client = rpcClient([]);
  const events = [aiEvent(excludedChat, 'a', '2026-12-03T22:00:00Z')];
  assert.deepEqual(await loadAiExcludedChats(client, 'tenant-a', events, {}), []);
  assert.deepEqual(await loadAiExcludedChats(client, 'tenant-a', events, { contact_exclusion_enabled: false }), []);
  assert.deepEqual(await loadAiExcludedChats(client, '', events, { contact_exclusion_enabled: true }), []);
  assert.deepEqual(await loadAiExcludedChats(null, 'tenant-a', events, { contact_exclusion_enabled: true }), []);
  assert.equal(client.calls.length, 0);
});

test('loadAiExcludedChats envia só as conversas de WhatsApp da tela, sem repetir, em lotes de 500', async () => {
  const chats = Array.from({ length: 501 }, (_, index) => `55219${String(index).padStart(8, '0')}@s.whatsapp.net`);
  const events = [
    ...chats.map((chat, index) => aiEvent(chat, `w${index}`, '2026-12-03T22:00:00Z')),
    aiEvent(chats[0], 'repeat', '2026-12-03T22:01:00Z'),
    { ...aiEvent('telegram-chat', 't1', '2026-12-03T22:00:00Z'), channel_type: 'telegram' },
    { ...aiEvent('', 'blank', '2026-12-03T22:00:00Z') },
  ];
  const client = rpcClient([{ data: [chats[3]], error: null }, { data: [chats[500]], error: null }]);
  const excluded = await loadAiExcludedChats(client, 'tenant-a', events, { contact_exclusion_enabled: 'true' });
  assert.deepEqual(excluded.sort(), [chats[3], chats[500]].sort());
  assert.equal(client.calls.length, 2);
  assert.deepEqual(client.calls.map(([name]) => name), ['magia_panel_contact_exclusions', 'magia_panel_contact_exclusions']);
  assert.deepEqual(client.calls.map(([, args]) => args.p_chats.length), [500, 1]);
  assert.ok(client.calls.every(([, args]) => args.p_tenant === 'tenant-a'));
  assert.deepEqual(new Set(client.calls.flatMap(([, args]) => args.p_chats)), new Set(chats));
});

test('loadAiExcludedChats falha quando a função do painel recusa', async () => {
  const client = rpcClient([{ data: null, error: { message: 'denied' } }]);
  await assert.rejects(
    loadAiExcludedChats(client, 'tenant-a', [aiEvent(excludedChat, 'a', '2026-12-03T22:00:00Z')], { contact_exclusion_enabled: true }),
    /contatos sem IA/,
  );
});

test('applyAiExclusion tira a IA do controle, preserva atendente e encerramento e não mexe em quem não está na lista', () => {
  const excluded = new Set([excludedChat]);
  const ai = { externalConversationId: excludedChat, status: 'ia_ativa', owner: 'Assistente IA', ownerId: null, ownerKind: 'ai' };
  assert.deepEqual(applyAiExclusion(ai, excluded), {
    externalConversationId: excludedChat, status: 'atendimento_humano', owner: null, ownerId: null, ownerKind: null, aiExcluded: true,
  });
  assert.equal(ai.status, 'ia_ativa');
  const agent = { externalConversationId: excludedChat, status: 'atendimento_humano', owner: 'Ana', ownerId: '7', ownerKind: 'agent' };
  assert.deepEqual(applyAiExclusion(agent, excluded), { ...agent, aiExcluded: true });
  const closed = { externalConversationId: excludedChat, status: 'finalizado', owner: null, ownerKind: 'none' };
  assert.deepEqual(applyAiExclusion(closed, excluded), { ...closed, aiExcluded: true });
  const outside = { externalConversationId: otherChat, status: 'ia_ativa', owner: 'Assistente IA', ownerKind: 'ai' };
  assert.equal(applyAiExclusion(outside, excluded), outside);
  // A marca já gravada vale sem a lista (atualização em tempo real).
  assert.equal(applyAiExclusion({ ...ai, aiExcluded: true }).status, 'atendimento_humano');
});

test('carga do painel: conversa e card de contato excluído deixam de mostrar a IA; os demais seguem iguais', () => {
  const data = loadedData([excludedChat]);
  const conversation = byChat(data.conversations, excludedChat);
  assert.equal(conversation.aiExcluded, true);
  assert.equal(conversation.status, 'atendimento_humano');
  assert.notEqual(conversation.ownerKind, 'ai');
  const card = byChat(allCards(data.kanbanColumns), excludedChat);
  assert.equal(card.aiExcluded, true);
  assert.notEqual(card.ownerKind, 'ai');
  assert.deepEqual(data.aiExcludedChats, [excludedChat]);

  const other = byChat(data.conversations, otherChat);
  assert.equal(other.aiExcluded, undefined);
  assert.equal(other.status, 'ia_ativa');
  const baseline = loadedData([]);
  assert.deepEqual(byChat(baseline.conversations, otherChat), other);
  assert.equal(byChat(baseline.conversations, excludedChat).status, 'ia_ativa');
});

test('selos: lista, cabeçalho e card do Kanban mostram IA desligada, nunca a IA', () => {
  const data = loadedData([excludedChat]);
  const conversation = byChat(data.conversations, excludedChat);
  const card = byChat(allCards(data.kanbanColumns), excludedChat);
  const column = data.kanbanColumns.find((item) => (item.cards || []).includes(card));
  const presentation = deriveConversationPresentationState(conversation, { matchingCard: { ...card, kanbanColumn: column } });
  assert.equal(presentation.aiExcluded, true);
  assert.equal(presentation.isHuman, true);
  assert.equal(presentation.isAiActive, false);
  assert.match(presentation.statusText, /IA desligada/);
  assert.deepEqual(conversationListTags(presentation, { ...card, kanbanColumn: column }).owner, { kind: 'ai_off', label: AI_EXCLUDED_LABEL });
  assert.notEqual(resolveConversationHeaderOwner(conversation, card, []).kind, 'ai');
  // Mesmo com um card de vendas em etapa da IA, o cabeçalho não volta para a IA.
  const salesCard = { ...card, salesStageKey: 'sales_qualifying', salesAiLocked: false, ownerKind: 'ai', owner: 'Assistente IA' };
  assert.notEqual(resolveConversationHeaderOwner(conversation, salesCard, []).kind, 'ai');
  assert.equal(kanbanCardLabels(card, column).owner, AI_EXCLUDED_LABEL);
  // Atendente nomeado continua aparecendo no card.
  assert.equal(kanbanCardLabels({ ...card, owner: 'Ana', ownerKind: 'agent' }, column).owner, 'Ana');
});

test('tempo real: devolver para a IA não traz o selo da IA de volta a contato excluído', () => {
  const data = loadedData([excludedChat]);
  // "Devolver para a IA" é o evento que, para os demais contatos, passa a conversa de volta à IA.
  const late = aiEvent(excludedChat, 'e3', '2026-12-03T22:05:00Z', { service: 'resume_ai', handoff: false });
  const baseline = loadedData([]);
  assert.equal(byChat(applyIncomingEventToConversations(baseline.conversations, { ...late, external_conversation_id: otherChat },
    'ic_salon', { kanbanColumns: baseline.kanbanColumns }), otherChat).status, 'ia_ativa');
  const conversations = applyIncomingEventToConversations(data.conversations, late, 'ic_salon', { kanbanColumns: data.kanbanColumns });
  const conversation = byChat(conversations, excludedChat);
  assert.equal(conversation.aiExcluded, true);
  assert.equal(conversation.status, 'atendimento_humano');
  assert.notEqual(conversation.ownerKind, 'ai');
  const columns = applyIncomingEventToKanban(data.kanbanColumns, late, 'ic_salon', []);
  const card = byChat(allCards(columns), excludedChat);
  assert.equal(card.aiExcluded, true);
  assert.notEqual(card.ownerKind, 'ai');
});

test('applyAiExclusionToColumns preserva colunas sem contato excluído', () => {
  const columns = [{ id: 'conversas_ia', cards: [{ externalConversationId: otherChat, ownerKind: 'ai', owner: 'Assistente IA' }] }];
  assert.deepEqual(applyAiExclusionToColumns(columns, new Set([excludedChat])), columns);
  assert.equal(applyAiExclusionToColumns(columns, new Set()), columns);
});
