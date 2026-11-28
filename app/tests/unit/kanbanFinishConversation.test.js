import test from 'node:test';
import assert from 'node:assert/strict';
import { canFinishConversationFromCard } from '../../src/services/kanban/kanbanCardReason.js';

// "Finalizar atendimento" no menu do card. Com agendamento independente (settings.appointment_outcome_tracking,
// hoje só o I&C Salon), o card do agendamento separado da conversa não encerra a conversa: ela tem o próprio card.

test('card da conversa aberta oferece finalizar', () => {
  assert.equal(canFinishConversationFromCard({}, { hasConversation: true, independentAppointments: true, closed: false }), true);
  assert.equal(canFinishConversationFromCard({}, { hasConversation: true, independentAppointments: false, closed: false }), true);
});

test('agendamento separado da conversa só oferece finalizar sem agendamento independente', () => {
  const detached = { detachedFromConversation: true };
  assert.equal(canFinishConversationFromCard(detached, { hasConversation: true, independentAppointments: true, closed: false }), false);
  assert.equal(canFinishConversationFromCard(detached, { hasConversation: true, independentAppointments: false, closed: false }), true);
});

test('sem conversa ou já encerrado não oferece finalizar', () => {
  assert.equal(canFinishConversationFromCard({}, { hasConversation: false, independentAppointments: false, closed: false }), false);
  assert.equal(canFinishConversationFromCard({}, { hasConversation: true, independentAppointments: false, closed: true }), false);
});
