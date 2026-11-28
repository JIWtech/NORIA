import test from 'node:test';
import assert from 'node:assert/strict';
import { eventsToKanban } from '../../src/services/kanban/eventsToKanban.js';
import { mapAppointment } from '../../src/services/appointments/appointmentPresentation.js';
import { buildEmptyClientData, buildLoadedClientData } from '../../src/services/clientData/clientDataTransforms.js';
import { BOARDS } from '../fixtures/kanbanPlacementCases.js';

// O card de agendamento independente (comparecimento, pedido separado da conversa) segue a opção do tenant
// settings.appointment_outcome_tracking, não o slug. Hoje só o I&C Salon tem a opção ligada.

const chat = '5521000009999@s.whatsapp.net';
const attended = (slug) => mapAppointment({
  id: 'appt-attended', title: 'Corte', status: 'completed', starts_at: '2026-11-10T16:00:00Z',
  created_at: '2026-11-09T10:00:00Z', updated_at: '2026-11-10T17:00:00Z',
  channel_type: 'whatsapp', external_conversation_id: chat, tenant_slug: slug,
});
const appointmentCards = (columns) => columns.flatMap((column) => column.cards).filter((card) => card.appointmentId === 'appt-attended');

for (const slug of ['ic_salon', 'noria']) {
  test(`${slug}: reserva concluída só sai do quadro com a opção ligada`, () => {
    const columns = BOARDS.ic_salon;
    const on = eventsToKanban([], slug, [attended(slug)], { columns, appointmentOutcomeTracking: true });
    const off = eventsToKanban([], slug, [attended(slug)], { columns });
    assert.equal(appointmentCards(on).length, 0);
    assert.equal(appointmentCards(off).length, 1);
  });
}

test('o carregamento passa a opção do tenant para o Kanban, com e sem eventos', () => {
  const base = { fallback: {}, tenantId: 't', enabledChannels: [], activeTenantSlug: 'ic_salon', appointments: [attended('ic_salon')],
    broadcastContacts: [], broadcastCampaigns: [], conversationReads: [], teamAgents: [], followUpJobs: [], salesLeads: [],
    kanbanConfig: { board: { settings: null }, columns: BOARDS.ic_salon } };
  const settings = { appointment_outcome_tracking: true };
  assert.equal(appointmentCards(buildEmptyClientData({ ...base, tenantSettings: settings }).kanbanColumns).length, 0);
  assert.equal(appointmentCards(buildEmptyClientData({ ...base, tenantSettings: {} }).kanbanColumns).length, 1);
  assert.equal(appointmentCards(buildLoadedClientData({ ...base, events: [], tenantSettings: settings }).kanbanColumns).length, 0);
  assert.equal(appointmentCards(buildLoadedClientData({ ...base, events: [], tenantSettings: null }).kanbanColumns).length, 1);
});
