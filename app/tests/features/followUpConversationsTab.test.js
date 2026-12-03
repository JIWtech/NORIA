import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyIncomingEventToConversations,
  eventsToConversations,
  getConversationTabCounts,
  matchesConversationTab,
} from '../../src/dataService.js';

const TENANT = 'nb_bronze';
const OTHER_TENANT = 'outro_tenant';
const AGENTS = [
  { id: 'ag-1', name: 'Carla', is_active: true },
  { id: 'ag-2', name: 'Bianca', is_active: true },
];

const makeEvent = (overrides = {}) => ({
  id: 'evt-1',
  tenant_slug: TENANT,
  channel_type: 'whatsapp',
  external_conversation_id: '5511999990001@s.whatsapp.net',
  contact_name: 'Juliana',
  direction: 'inbound',
  sender_type: 'contact',
  service: 'general',
  stage: 'Conversas IA',
  message_text: 'Oi, gostaria de informações',
  handoff: false,
  created_at: '2026-12-03T10:00:00.000Z',
  raw_payload: {},
  ...overrides,
});

const followUpEvent = (chat, id = 'fu-1', createdAt = '2026-12-03T13:00:00.000Z') => makeEvent({
  id,
  external_conversation_id: chat,
  direction: 'outbound',
  sender_type: 'assistant',
  service: 'follow_up',
  stage: 'Follow-up 3h',
  message_text: 'Oi! Ficou alguma dúvida?',
  created_at: createdAt,
  raw_payload: { follow_up: { step_key: '3h' } },
});

test('carga: follow-up sem humano fica na aba follow_up; cliente respondeu vai para ativas; finalizada sai de ambas', () => {
  const waitingChat = '5511999990010@s.whatsapp.net';
  const repliedChat = '5511999990011@s.whatsapp.net';
  const closedChat = '5511999990012@s.whatsapp.net';

  const events = [
    makeEvent({ id: 'w-1', external_conversation_id: waitingChat, contact_name: 'Aguardando' }),
    followUpEvent(waitingChat, 'w-2', '2026-12-03T13:00:00.000Z'),

    makeEvent({ id: 'r-1', external_conversation_id: repliedChat, contact_name: 'Respondeu' }),
    followUpEvent(repliedChat, 'r-2', '2026-12-03T13:00:00.000Z'),
    makeEvent({
      id: 'r-3',
      external_conversation_id: repliedChat,
      contact_name: 'Respondeu',
      message_text: 'Quero agendar sim!',
      created_at: '2026-12-03T13:30:00.000Z',
    }),

    makeEvent({ id: 'c-1', external_conversation_id: closedChat, contact_name: 'Encerrada' }),
    followUpEvent(closedChat, 'c-2', '2026-12-03T13:00:00.000Z'),
    makeEvent({
      id: 'c-3',
      external_conversation_id: closedChat,
      contact_name: 'Encerrada',
      direction: 'outbound',
      sender_type: 'system',
      service: 'conversation_closed',
      stage: 'Finalizado',
      message_text: 'Atendimento encerrado',
      created_at: '2026-12-03T14:00:00.000Z',
    }),
  ];

  const conversations = eventsToConversations(events, TENANT, AGENTS);
  const byChat = new Map(conversations.map((conv) => [conv.externalConversationId, conv]));

  const waiting = byChat.get(waitingChat);
  assert.equal(waiting.waitingForFollowUp, true);
  assert.equal(waiting.waitingSince, '2026-12-03T13:00:00.000Z');
  assert.equal(matchesConversationTab(waiting, 'follow_up'), true);
  assert.equal(matchesConversationTab(waiting, 'ativas'), false);

  const replied = byChat.get(repliedChat);
  assert.equal(replied.waitingForFollowUp, false);
  assert.equal(replied.waitingSince, null);
  assert.equal(matchesConversationTab(replied, 'ativas'), true);
  assert.equal(matchesConversationTab(replied, 'follow_up'), false);

  const closed = byChat.get(closedChat);
  assert.equal(closed.waitingForFollowUp, false);
  assert.equal(closed.waitingSince, null);
  assert.equal(matchesConversationTab(closed, 'ativas'), false);
  assert.equal(matchesConversationTab(closed, 'follow_up'), false);
  assert.equal(matchesConversationTab(closed, 'encerradas'), true);

  const counts = getConversationTabCounts(conversations);
  assert.equal(counts.ativas, 1);
  assert.equal(counts.followUp, 1);
  assert.equal(counts.encerradas, 1);
});

test('carga: follow-up seguido de operador assumindo vai para aba ativas mesmo sem resposta do cliente', () => {
  const assignedChat = '5511999990020@s.whatsapp.net';
  const manualReplyChat = '5511999990021@s.whatsapp.net';
  const handoffChat = '5511999990022@s.whatsapp.net';
  const unassignedQueueChat = '5511999990023@s.whatsapp.net';

  const events = [
    // 1. Atribuição explícita via botão Assumir (mesmo com stage vazio e handoff=false)
    makeEvent({ id: 'a-1', external_conversation_id: assignedChat }),
    followUpEvent(assignedChat, 'a-2', '2026-12-03T13:00:00.000Z'),
    makeEvent({
      id: 'a-3',
      external_conversation_id: assignedChat,
      direction: 'outbound',
      sender_type: 'system',
      service: 'conversation_assigned',
      stage: '',
      handoff: false,
      sent_by_user: 'Carla',
      message_text: 'Conversa atribuída a Carla',
      created_at: '2026-12-03T13:15:00.000Z',
      raw_payload: { command: 'assign_conversation', assignee: { id: 'ag-1', name: 'Carla' } },
    }),

    // 2. Resposta manual do operador (ex.: pelo WhatsApp fromMe) sem resposta do cliente
    makeEvent({ id: 'm-1', external_conversation_id: manualReplyChat }),
    followUpEvent(manualReplyChat, 'm-2', '2026-12-03T13:00:00.000Z'),
    makeEvent({
      id: 'm-3',
      external_conversation_id: manualReplyChat,
      direction: 'outbound',
      sender_type: 'agent',
      service: 'manual_reply',
      ai_provider: 'human_operator',
      stage: '',
      handoff: false,
      message_text: 'Oi, assumi por aqui!',
      created_at: '2026-12-03T13:20:00.000Z',
      raw_payload: { outbound_origin: 'whatsapp_fromMe', magia_operator: { source: 'whatsapp_fromMe' } },
    }),

    // 3. Handoff para atendimento humano
    makeEvent({ id: 'h-1', external_conversation_id: handoffChat }),
    followUpEvent(handoffChat, 'h-2', '2026-12-03T13:00:00.000Z'),
    makeEvent({
      id: 'h-3',
      external_conversation_id: handoffChat,
      direction: 'outbound',
      sender_type: 'assistant',
      service: 'atendimento_humano',
      stage: 'Atendimento humano',
      handoff: true,
      message_text: 'Vou chamar a equipe para continuar com você.',
      created_at: '2026-12-03T13:25:00.000Z',
    }),

    // 4. handoff_requested sem agente único definido (2 agentes ativos -> Sem responsável)
    makeEvent({ id: 'q-1', external_conversation_id: unassignedQueueChat }),
    followUpEvent(unassignedQueueChat, 'q-2', '2026-12-03T13:00:00.000Z'),
    makeEvent({
      id: 'q-3',
      external_conversation_id: unassignedQueueChat,
      direction: 'outbound',
      sender_type: 'system',
      service: 'handoff_requested',
      stage: '',
      handoff: false,
      message_text: 'Atendimento humano solicitado',
      created_at: '2026-12-03T13:30:00.000Z',
    }),
  ];

  const conversations = eventsToConversations(events, TENANT, AGENTS);
  assert.equal(conversations.length, 4);

  for (const conv of conversations) {
    assert.equal(conv.status, 'atendimento_humano', `${conv.externalConversationId}: status deve ser atendimento_humano`);
    assert.equal(conv.waitingForFollowUp, false, `${conv.externalConversationId}: não deve continuar em waitingForFollowUp`);
    assert.equal(conv.waitingSince, null, `${conv.externalConversationId}: waitingSince deve ser limpo`);
    assert.equal(matchesConversationTab(conv, 'ativas'), true, `${conv.externalConversationId}: deve aparecer na aba ativas`);
    assert.equal(matchesConversationTab(conv, 'follow_up'), false, `${conv.externalConversationId}: deve sair da aba follow_up`);
  }

  const counts = getConversationTabCounts(conversations);
  assert.equal(counts.ativas, 4);
  assert.equal(counts.followUp, 0);
});

test('tempo real: follow-up -> aba follow_up; operador assume / cliente responde / encerra atualizam a aba corretamente', () => {
  const chatAssigned = '5511999990030@s.whatsapp.net';
  const chatManual = '5511999990031@s.whatsapp.net';
  const chatReply = '5511999990032@s.whatsapp.net';
  const chatClosed = '5511999990033@s.whatsapp.net';

  let list = eventsToConversations([
    makeEvent({ id: 'rt-a1', external_conversation_id: chatAssigned }),
    makeEvent({ id: 'rt-m1', external_conversation_id: chatManual }),
    makeEvent({ id: 'rt-r1', external_conversation_id: chatReply }),
    makeEvent({ id: 'rt-c1', external_conversation_id: chatClosed }),
  ], TENANT, AGENTS);

  // IA envia follow-up nas 4 conversas em tempo real -> todas vão para follow_up.
  for (const [idx, chat] of [chatAssigned, chatManual, chatReply, chatClosed].entries()) {
    list = applyIncomingEventToConversations(
      list,
      followUpEvent(chat, `rt-fu-${idx}`, '2026-12-03T13:00:00.000Z'),
      TENANT,
      { teamAgents: AGENTS },
    );
  }
  assert.equal(getConversationTabCounts(list).followUp, 4);
  assert.equal(getConversationTabCounts(list).ativas, 0);

  // Isolamento multi-tenant: atribuição de outro tenant com o mesmo chat não altera o tenant atual.
  list = applyIncomingEventToConversations(
    list,
    makeEvent({
      id: 'rt-other-tenant',
      tenant_slug: OTHER_TENANT,
      external_conversation_id: chatAssigned,
      direction: 'outbound',
      sender_type: 'system',
      service: 'conversation_assigned',
      stage: 'Atendimento humano',
      handoff: true,
      created_at: '2026-12-03T13:05:00.000Z',
      raw_payload: { assignee: { id: 'ag-9', name: 'Outro' } },
    }),
    TENANT,
    { teamAgents: AGENTS },
  );
  assert.equal(getConversationTabCounts(list).followUp, 4);

  // 1. Operador assume via conversation_assigned -> aba ativas
  list = applyIncomingEventToConversations(
    list,
    makeEvent({
      id: 'rt-a2',
      external_conversation_id: chatAssigned,
      direction: 'outbound',
      sender_type: 'system',
      service: 'conversation_assigned',
      stage: 'Atendimento humano',
      handoff: true,
      sent_by_user: 'Carla',
      message_text: 'Conversa atribuída a Carla',
      created_at: '2026-12-03T13:10:00.000Z',
      raw_payload: { command: 'assign_conversation', assignee: { id: 'ag-1', name: 'Carla' } },
    }),
    TENANT,
    { teamAgents: AGENTS },
  );

  // 2. Operador responde via manual_reply (sem assignee explícito) -> aba ativas e dono não fica como IA
  list = applyIncomingEventToConversations(
    list,
    makeEvent({
      id: 'rt-m2',
      external_conversation_id: chatManual,
      direction: 'outbound',
      sender_type: 'agent',
      service: 'manual_reply',
      ai_provider: 'human_operator',
      stage: '',
      handoff: false,
      message_text: 'Olá, posso te ajudar agora!',
      created_at: '2026-12-03T13:12:00.000Z',
      raw_payload: { outbound_origin: 'whatsapp_fromMe', magia_operator: { source: 'whatsapp_fromMe' } },
    }),
    TENANT,
    { teamAgents: AGENTS },
  );

  // 3. Cliente responde -> aba ativas
  list = applyIncomingEventToConversations(
    list,
    makeEvent({
      id: 'rt-r2',
      external_conversation_id: chatReply,
      message_text: 'Oi, quero marcar para sexta',
      created_at: '2026-12-03T13:15:00.000Z',
    }),
    TENANT,
    { teamAgents: AGENTS },
  );

  // 4. Conversa finalizada -> fora de ativas e fora de follow_up (encerradas)
  list = applyIncomingEventToConversations(
    list,
    makeEvent({
      id: 'rt-c2',
      external_conversation_id: chatClosed,
      direction: 'outbound',
      sender_type: 'system',
      service: 'conversation_closed',
      stage: 'Finalizado',
      message_text: 'Atendimento encerrado',
      created_at: '2026-12-03T13:20:00.000Z',
    }),
    TENANT,
    { teamAgents: AGENTS },
  );

  const byChat = new Map(list.map((conv) => [conv.externalConversationId, conv]));

  const assigned = byChat.get(chatAssigned);
  assert.equal(assigned.status, 'atendimento_humano');
  assert.equal(assigned.ownerKind, 'agent');
  assert.equal(assigned.waitingForFollowUp, false);
  assert.equal(assigned.waitingSince, null);
  assert.equal(matchesConversationTab(assigned, 'ativas'), true);
  assert.equal(matchesConversationTab(assigned, 'follow_up'), false);

  const manual = byChat.get(chatManual);
  assert.equal(manual.status, 'atendimento_humano');
  assert.notEqual(manual.ownerKind, 'ai');
  assert.equal(manual.waitingForFollowUp, false);
  assert.equal(manual.waitingSince, null);
  assert.equal(matchesConversationTab(manual, 'ativas'), true);
  assert.equal(matchesConversationTab(manual, 'follow_up'), false);

  const replied = byChat.get(chatReply);
  assert.equal(replied.waitingForFollowUp, false);
  assert.equal(matchesConversationTab(replied, 'ativas'), true);
  assert.equal(matchesConversationTab(replied, 'follow_up'), false);

  const closed = byChat.get(chatClosed);
  assert.equal(closed.waitingForFollowUp, false);
  assert.equal(matchesConversationTab(closed, 'ativas'), false);
  assert.equal(matchesConversationTab(closed, 'follow_up'), false);
  assert.equal(matchesConversationTab(closed, 'encerradas'), true);

  const counts = getConversationTabCounts(list);
  assert.equal(counts.ativas, 3);
  assert.equal(counts.followUp, 0);
  assert.equal(counts.encerradas, 1);
});
