import test from 'node:test';
import assert from 'node:assert/strict';
import { getConversationTabCounts, matchesConversationTab } from '../../src/services/timeline/conversationFilters.js';
import { isCommercialContact } from '../../src/services/contacts/contactCategory.js';

// Números comerciais (fornecedor, telefone fixo, conta comercial) saem das abas de atendimento e ficam na aba
// "Comerciais": continuam acessíveis, porque a detecção pode errar e às vezes a equipe precisa responder.

const customer = { id: 'c1', contactCategory: 'customer', unread: 1 };
const commercial = { id: 'c2', contactCategory: 'commercial', unread: 2 };
const suppressed = { id: 'c3', contactCategory: 'customer', service: 'non_customer' };
const suppressedByAi = { id: 'c4', ai_provider: 'non_customer_suppression' };
const closedCommercial = { id: 'c5', contactCategory: 'commercial', status: 'finalizado', stage: 'Finalizado' };
const followUpCommercial = { id: 'c6', contactCategory: 'commercial', waitingForFollowUp: true };

test('reconhece o contato comercial pela categoria e pela supressão da IA', () => {
  assert.equal(isCommercialContact(customer), false);
  assert.equal(isCommercialContact(commercial), true);
  assert.equal(isCommercialContact(suppressed), true);
  assert.equal(isCommercialContact(suppressedByAi), true);
  assert.equal(isCommercialContact(null), false);
});

test('comerciais só aparecem na aba Comerciais, abertos ou encerrados', () => {
  for (const conversation of [commercial, suppressed, suppressedByAi, closedCommercial, followUpCommercial]) {
    for (const tab of ['ativas', 'nao_lidas', 'encerradas', 'follow_up']) {
      assert.equal(matchesConversationTab(conversation, tab), false, `${conversation.id} em ${tab}`);
    }
    assert.equal(matchesConversationTab(conversation, 'comerciais'), true, conversation.id);
  }
  assert.equal(matchesConversationTab(customer, 'comerciais'), false);
  assert.equal(matchesConversationTab(customer, 'ativas'), true);
  assert.equal(matchesConversationTab(customer, 'nao_lidas'), true);
});

test('as contagens das abas não incluem comerciais e a aba Comerciais tem a própria', () => {
  const counts = getConversationTabCounts([customer, commercial, suppressed, suppressedByAi, closedCommercial, followUpCommercial]);
  assert.equal(counts.activeCount, 1);
  assert.equal(counts.unreadCount, 1);
  assert.equal(counts.closedCount, 0);
  assert.equal(counts.followUpCount, 0);
  assert.equal(counts.commercialCount, 5);
  assert.equal(getConversationTabCounts(null).commercialCount, 0);
});
