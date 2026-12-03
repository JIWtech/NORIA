import test from 'node:test';
import assert from 'node:assert/strict';
import { isConversationHumanControlled } from '../../src/services/conversations/conversationLifecycle.js';
import {
  isConversationWaitingForFollowUp,
  formatWaitingDuration,
  matchesResponsibleFilter,
  matchesConversationTab,
  sortConversationsForTab,
  getConversationTabCounts,
  formatConversationCardOrigin,
  formatMediaPreviewWithIcon,
} from '../../src/dataService.js';

test('conversation filters: preserve follow-up, duration, and responsible contracts through the facade', () => {
  const waiting = {
    latestFollowUpAt: '2026-10-06T13:00:00.000Z',
    latestCustomerInboundAt: '2026-10-06T10:00:00.000Z',
  };
  const closed = { ...waiting, status: 'finalizado' };
  const ai = { status: 'ia_ativa', owner: 'Assistente IA', ownerKind: 'ai' };
  const human = { status: 'atendimento_humano', owner: 'Wesley', ownerId: 'agent-1', ownerKind: 'agent' };

  assert.equal(isConversationWaitingForFollowUp(waiting), true);
  assert.equal(isConversationWaitingForFollowUp(closed), false);
  assert.equal(formatWaitingDuration('2026-10-06T14:45:00.000Z', Date.parse('2026-10-06T15:00:00.000Z')), 'Aguardando cliente há 15m');
  assert.equal(formatWaitingDuration(undefined, Date.parse('2026-10-06T15:00:00.000Z')), 'Aguardando cliente');
  assert.equal(matchesResponsibleFilter(ai, 'ia'), true);
  assert.equal(matchesResponsibleFilter(human, 'humano'), true);
  assert.equal(matchesResponsibleFilter(human, 'AGENT-1'), true);
  assert.equal(matchesResponsibleFilter({}, 'ia'), true);
});

test('conversation filters: preserve tab, count, and sorting contracts through the facade', () => {
  const active = { id: 'active', status: 'ia_ativa', unread: 1, lastActivityAt: '2026-10-06T13:00:00.000Z' };
  const followUp = { id: 'follow-up', status: 'ia_ativa', waitingForFollowUp: true, waitingSince: '2026-10-06T12:00:00.000Z', lastActivityAt: '2026-10-06T14:00:00.000Z' };
  const closed = { id: 'closed', status: 'finalizado', waitingForFollowUp: true, unread: 3, lastActivityAt: '2026-10-06T15:00:00.000Z' };
  const sameTimeA = { id: 'same-a', lastActivityAt: '2026-10-06T10:00:00.000Z' };
  const sameTimeB = { id: 'same-b', lastActivityAt: '2026-10-06T10:00:00.000Z' };

  assert.equal(matchesConversationTab(active, 'ativas'), true);
  assert.equal(matchesConversationTab(followUp, 'follow_up'), true);
  assert.equal(matchesConversationTab(closed, 'encerradas'), true);
  assert.equal(matchesConversationTab(closed, 'nao_lidas'), false);
  assert.deepEqual(getConversationTabCounts([active, followUp, closed]), {
    ativas: 1,
    naoLidas: 1,
    followUp: 1,
    encerradas: 1,
    activeCount: 1,
    unreadCount: 1,
    closedCount: 1,
    followUpCount: 1,
    // Aba Comerciais (28/11): números comerciais têm contagem própria, fora das abas de atendimento.
    comerciais: 0,
    commercialCount: 0,
  });
  assert.deepEqual(sortConversationsForTab([sameTimeA, sameTimeB], 'ativas').map(({ id }) => id), ['same-a', 'same-b']);
  assert.deepEqual(sortConversationsForTab([followUp, { ...active, waitingSince: '2026-10-06T11:00:00.000Z' }], 'follow_up').map(({ id }) => id), ['follow-up', 'active']);
  assert.deepEqual(sortConversationsForTab(null, 'ativas'), []);
});

test('conversation filters: preserve card-origin and media-preview fallbacks through the facade', () => {
  assert.equal(formatConversationCardOrigin({ waitingForFollowUp: true, lastMessageSenderType: 'ai' }), 'Follow-up');
  assert.equal(formatConversationCardOrigin({ lastMessageSenderType: 'agent' }), 'Você');
  assert.equal(formatConversationCardOrigin({}), 'Cliente');
  assert.deepEqual(formatMediaPreviewWithIcon('[image]: orçamento'), { icon: '📷', text: 'orçamento' });
  assert.deepEqual(formatMediaPreviewWithIcon('[document]'), { icon: '📄', text: 'Documento' });
  assert.deepEqual(formatMediaPreviewWithIcon(null), { icon: null, text: '' });
});

test('conversation filters: conversa sob controle humano nunca aguarda follow-up e fica em ativas', () => {
  const baseFollowUp = {
    latestFollowUpAt: '2026-12-03T13:00:00.000Z',
    latestCustomerInboundAt: '2026-12-03T10:00:00.000Z',
  };

  assert.equal(isConversationHumanControlled({ ...baseFollowUp, status: 'ia_ativa', owner: 'Assistente IA', ownerKind: 'ai' }), false);
  assert.equal(isConversationHumanControlled({ ...baseFollowUp, owner: 'Sem responsável', ownerKind: 'none' }), false);
  assert.equal(isConversationWaitingForFollowUp({ ...baseFollowUp, status: 'ia_ativa', owner: 'Assistente IA', ownerKind: 'ai' }), true);
  assert.equal(isConversationWaitingForFollowUp({ ...baseFollowUp, owner: 'Sem responsável', ownerKind: 'none' }), true);

  const humanCases = [
    { label: 'status atendimento_humano', conv: { ...baseFollowUp, status: 'atendimento_humano' } },
    { label: 'ownerKind agent', conv: { ...baseFollowUp, status: 'ia_ativa', ownerKind: 'agent', owner: 'Ana' } },
    { label: 'handoff true', conv: { ...baseFollowUp, status: 'ia_ativa', handoff: true } },
    { label: 'stage Atendimento humano', conv: { ...baseFollowUp, status: 'ia_ativa', stage: 'Atendimento humano' } },
    { label: 'stage Com humano', conv: { ...baseFollowUp, status: 'ia_ativa', stage: 'Com humano' } },
    { label: 'salesAiLocked true', conv: { ...baseFollowUp, status: 'ia_ativa', salesAiLocked: true } },
    { label: 'owner humano explícito', conv: { ...baseFollowUp, owner: 'Mariana' } },
  ];

  for (const { label, conv } of humanCases) {
    assert.equal(isConversationHumanControlled(conv), true, `${label}: deve ser humano`);
    assert.equal(isConversationWaitingForFollowUp(conv), false, `${label}: não deve aguardar follow-up`);
  }

  // Mesmo se um objeto em cache vier com waitingForFollowUp=true, controle humano permanece em Ativas.
  const staleHuman = {
    id: 'stale-human',
    status: 'atendimento_humano',
    ownerKind: 'agent',
    owner: 'Ana',
    waitingForFollowUp: true,
    ...baseFollowUp,
  };
  assert.equal(matchesConversationTab(staleHuman, 'ativas'), true);
  assert.equal(matchesConversationTab(staleHuman, 'follow_up'), false);
  assert.deepEqual(getConversationTabCounts([staleHuman]), {
    ativas: 1,
    naoLidas: 0,
    followUp: 0,
    encerradas: 0,
    activeCount: 1,
    unreadCount: 0,
    closedCount: 0,
    followUpCount: 0,
    comerciais: 0,
    commercialCount: 0,
  });

  // Conversa finalizada por serviço ou estágio não é humana nem aguarda follow-up.
  assert.equal(isConversationHumanControlled({ ...baseFollowUp, status: 'finalizado', ownerKind: 'agent', owner: 'Ana' }), false);
  assert.equal(isConversationWaitingForFollowUp({ ...baseFollowUp, service: 'conversation_closed' }), false);
  assert.equal(isConversationWaitingForFollowUp({ ...baseFollowUp, stage: 'Finalizado' }), false);
  assert.equal(isConversationWaitingForFollowUp({
    ...baseFollowUp,
    latestCustomerInboundAt: '2026-12-03T14:00:00.000Z',
  }), false);
});
