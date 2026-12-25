import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDate } from '../../src/utils/dateFormatting.js';
import { matchesResponsibleFilter } from '../../src/services/timeline/conversationFilters.js';

test('formatDate handles empty, invalid, and valid dates safely without throwing RangeError', () => {
  assert.equal(formatDate(null), 'Agora');
  assert.equal(formatDate(''), 'Agora');
  assert.equal(formatDate('invalid-iso-string'), 'Agora');
  assert.equal(formatDate(undefined), 'Agora');
  
  const validIso = '2026-03-15T14:30:00.000Z';
  const formatted = formatDate(validIso);
  assert.ok(typeof formatted === 'string' && formatted.length > 5);
});

test('matchesResponsibleFilter matches agent and unassigned human conversations when filtering by that agent', () => {
  const convOwnedByWesley = {
    status: 'atendimento_humano',
    owner: 'Wesley',
    ownerKind: 'agent',
  };
  const convHumanUnassigned = {
    status: 'atendimento_humano',
    owner: null,
    ownerKind: 'agent',
  };
  const convHumanGenericOwner = {
    status: 'atendimento_humano',
    owner: 'Atendimento humano',
  };
  const convOtherAgent = {
    status: 'atendimento_humano',
    owner: 'Carlos',
    ownerKind: 'agent',
  };
  const convAi = {
    status: 'ia_ativa',
    owner: 'Assistente IA',
    ownerKind: 'ai',
  };

  // Filtro "Wesley" deve casar com convOwnedByWesley e conversas humanas sem outro atendente fixo
  assert.equal(matchesResponsibleFilter(convOwnedByWesley, 'Wesley'), true);
  assert.equal(matchesResponsibleFilter(convHumanUnassigned, 'Wesley'), true);
  assert.equal(matchesResponsibleFilter(convHumanGenericOwner, 'Wesley'), true);
  
  // NUNCA deve casar com Carlos nem com IA
  assert.equal(matchesResponsibleFilter(convOtherAgent, 'Wesley'), false);
  assert.equal(matchesResponsibleFilter(convAi, 'Wesley'), false);
});
