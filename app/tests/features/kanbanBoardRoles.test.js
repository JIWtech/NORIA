import test from 'node:test';
import assert from 'node:assert/strict';
import { eventsToKanban } from '../../src/services/kanban/eventsToKanban.js';
import { applyIncomingEventToKanban } from '../../src/services/kanban/applyIncomingEvent.js';
import { createMoveKanbanCard } from '../../src/services/kanban/kanbanCardMovement.js';
import { placeKanbanCard } from '../../src/services/kanban/pendingKanbanMoves.js';
import { mapAppointment } from '../../src/services/appointments/appointmentPresentation.js';
import { BOARDS, makeEvents } from '../fixtures/kanbanPlacementCases.js';

// Mapa papel → coluna no quadro (kanban_boards.settings.kanban_roles): a carga completa e o tempo real
// precisam chegar à mesma coluna. Quadro sem mapa: ver kanbanPlacementCharacterization.test.js.

const slug = 'clinica_nubia_oficial';
const custom = [
  ...BOARDS[slug],
  { id: 'triagem-id', automation_key: 'triagem_humana', name: 'Triagem humana', position: 20, owner_role: 'human' },
  { id: 'ia-id', automation_key: 'atendimento_ia', name: 'Atendimento IA', position: 21, owner_role: 'ai' },
];
const where = (columns) => columns.find((column) => column.cards.length)?.automationKey || null;
const place = (config, name) => {
  const { initial, incoming } = makeEvents(slug, name);
  return {
    loaded: where(eventsToKanban([initial, incoming], slug, [], config)),
    live: where(applyIncomingEventToKanban(eventsToKanban([initial], slug, [], config), incoming, slug)),
  };
};

test('a coluna configurada para o papel recebe o card nos dois caminhos', () => {
  const config = { board: { settings: { kanban_roles: { human_waiting: 'triagem_humana', ai_active: 'atendimento_ia' } } }, columns: custom };
  assert.deepEqual(place(config, 'transferencia_pela_ia'), { loaded: 'triagem_humana', live: 'triagem_humana' });
  assert.deepEqual(place(config, 'transferencia_pedida'), { loaded: 'triagem_humana', live: 'triagem_humana' });
  assert.deepEqual(place(config, 'ia_respondeu'), { loaded: 'atendimento_ia', live: 'atendimento_ia' });
  assert.deepEqual(place(config, 'turno_em_andamento').loaded, 'atendimento_ia');
  // Papéis fora do mapa seguem o padrão.
  assert.deepEqual(place(config, 'atendente_assumiu'), { loaded: 'com_humano', live: 'com_humano' });
  assert.deepEqual(place(config, 'encerrada'), { loaded: 'finalizadas', live: 'finalizadas' });
});

test('mapa apontando para coluna que não existe no quadro cai no padrão', () => {
  const config = { board: { settings: { kanban_roles: { human_waiting: 'coluna_inexistente' } } }, columns: BOARDS[slug] };
  assert.deepEqual(place(config, 'transferencia_pela_ia'), { loaded: 'aguardando_humano', live: 'aguardando_humano' });
});

test('mapa que contradiz o dono da coluna é descartado e o padrão vale', () => {
  const config = { board: { settings: { kanban_roles: {
    human_waiting: 'atendimento_ia', // papel humano em coluna da IA
    ai_active: 'triagem_humana', // papel da IA em coluna humana
    closed: 'com_humano', // encerramento só em coluna neutra
  } } }, columns: custom };
  assert.deepEqual(place(config, 'transferencia_pela_ia'), { loaded: 'aguardando_humano', live: 'aguardando_humano' });
  assert.deepEqual(place(config, 'ia_respondeu'), { loaded: 'conversas_ia', live: 'conversas_ia' });
  assert.deepEqual(place(config, 'encerrada'), { loaded: 'finalizadas', live: 'finalizadas' });
  const columns = eventsToKanban([], slug, [], config);
  assert.ok(columns.every((column) => !Object.prototype.hasOwnProperty.call(column, 'kanbanRoles')));
});

test('coluna de encerramento só recebe papel de encerramento', () => {
  const config = { board: { settings: { kanban_roles: {
    ai_active: 'finalizadas', human_waiting: 'finalizadas', technical_review: 'finalizadas', closed: 'finalizadas',
  } } }, columns: custom };
  assert.deepEqual(eventsToKanban([], slug, [], config)[0].kanbanRoles, { closed: ['finalizadas'] });
  assert.deepEqual(place(config, 'ia_respondeu'), { loaded: 'conversas_ia', live: 'conversas_ia' });
  assert.deepEqual(place(config, 'erro_tecnico'), { loaded: 'aguardando_humano', live: 'aguardando_humano' });
});

test('coluna especial só recebe o próprio papel pelo mapa', () => {
  const config = { board: { settings: { kanban_roles: {
    ai_active: 'follow_ups', // follow-up tem regra própria (bloqueia movimento manual)
    human_waiting: 'agendamentos', // agendamento exige reserva
    follow_up_waiting: 'follow_ups', // o próprio papel: aceito
  } } }, columns: custom };
  const columns = eventsToKanban([], slug, [], config);
  assert.deepEqual(columns[0].kanbanRoles, { follow_up_waiting: ['follow_ups'] });
  assert.deepEqual(place(config, 'ia_respondeu'), { loaded: 'conversas_ia', live: 'conversas_ia' });
  assert.deepEqual(place(config, 'transferencia_pela_ia'), { loaded: 'aguardando_humano', live: 'aguardando_humano' });
});

// Regras secundárias (dono, reabertura, agendamento) precisam reconhecer as colunas do mapa como as padrão.
const roleConfig = { board: { settings: { kanban_roles: { human_waiting: 'triagem_humana', ai_active: 'atendimento_ia' } } }, columns: custom };
const cardOf = (columns) => columns.flatMap((column) => column.cards.map((card) => ({ ...card, columnKey: column.automationKey })))
  .find((card) => card.externalConversationId?.startsWith('55210000'));

test('coluna de espera do mapa fica sem responsável nos dois caminhos, mesmo com atendente ativo', () => {
  const { initial, incoming } = makeEvents(slug, 'transferencia_pela_ia');
  // Com atendente ativo, a transferência escolheria alguém se a coluna não fosse reconhecida como espera.
  const agents = [{ id: 'agent-1', name: 'Ana', is_active: true }];
  const loaded = cardOf(eventsToKanban([initial, incoming], slug, [], roleConfig, [], [], agents));
  const live = cardOf(applyIncomingEventToKanban(eventsToKanban([initial], slug, [], roleConfig, [], [], agents), incoming, slug, agents));
  assert.equal(loaded.columnKey, 'triagem_humana');
  assert.equal(live.columnKey, 'triagem_humana');
  assert.equal(loaded.ownerKind, 'none');
  assert.equal(live.ownerKind, 'none');
});

test('reabertura em tempo real vai para a coluna da IA do mapa, como na carga completa', () => {
  const { initial } = makeEvents(slug, 'encerrada');
  const closed = { ...initial, id: 'close-1', service: 'conversation_closed', stage: 'Finalizado', direction: 'internal',
    created_at: new Date(Date.now() - 15 * 60000).toISOString() };
  const reopen = { ...initial, id: 'reopen-1', stage: 'Qualificacao', direction: 'inbound', sender_type: 'contact',
    created_at: new Date(Date.now() - 5 * 60000).toISOString() };
  const loaded = cardOf(eventsToKanban([initial, closed, reopen], slug, [], roleConfig));
  const live = cardOf(applyIncomingEventToKanban(eventsToKanban([initial, closed], slug, [], roleConfig), reopen, slug));
  assert.equal(loaded.columnKey, 'atendimento_ia');
  assert.equal(live.columnKey, 'atendimento_ia');
});

test('agendamento confirmado e futuro puxa o card da coluna da IA do mapa', () => {
  const { initial, incoming } = makeEvents(slug, 'ia_respondeu');
  const appointment = mapAppointment({
    id: 'appt-roles', title: 'Sessão', status: 'confirmed', starts_at: new Date(Date.now() + 48 * 3600000).toISOString(),
    created_at: new Date(Date.now() - 60 * 60000).toISOString(), updated_at: new Date(Date.now() - 60 * 60000).toISOString(),
    channel_type: 'whatsapp', external_conversation_id: incoming.external_conversation_id,
  });
  const loaded = eventsToKanban([initial, incoming], slug, [appointment], roleConfig);
  assert.equal(cardOf(loaded).columnKey, 'agendamentos');
  const followUp = { ...incoming, id: 'ai-after', created_at: new Date(Date.now() - 1 * 60000).toISOString() };
  assert.equal(cardOf(applyIncomingEventToKanban(loaded, followUp, slug)).columnKey, 'agendamentos');
});

test('movimento manual para a coluna de espera do mapa grava pedido de atendimento, não atribuição', async () => {
  const move = createMoveKanbanCard({ getClient: () => null, loadTenant: async () => null });
  const columns = eventsToKanban([], slug, [], roleConfig);
  const target = columns.find((column) => column.automationKey === 'triagem_humana');
  const [event] = await move(slug, { id: 'card-1', externalConversationId: '5521000000777@s.whatsapp.net', channelType: 'whatsapp', targetColumnId: 'conversas_ia' },
    'triagem_humana', 'Operadora', target);
  assert.equal(event.service, 'handoff_requested');
});

test('arrasto para coluna neutra do mapa segue o papel: IA retoma, atendente assume', async () => {
  const neutral = [
    ...BOARDS[slug],
    { id: 'vitrine-id', automation_key: 'vitrine_ia', name: 'Vitrine IA', position: 30, owner_role: 'neutral' },
    { id: 'balcao-id', automation_key: 'balcao', name: 'Balcão', position: 31, owner_role: 'neutral' },
  ];
  const config = { board: { settings: { kanban_roles: { ai_active: 'vitrine_ia', human_assigned: 'balcao' } } }, columns: neutral };
  const columns = eventsToKanban([], slug, [], config);
  const move = createMoveKanbanCard({ getClient: () => null, loadTenant: async () => null });
  const card = { id: 'card-2', externalConversationId: '5521000000778@s.whatsapp.net', channelType: 'whatsapp', targetColumnId: 'com_humano' };
  const [toAi] = await move(slug, card, 'vitrine_ia', 'Operadora', columns.find((column) => column.automationKey === 'vitrine_ia'));
  const [toAgent] = await move(slug, { ...card, targetColumnId: 'conversas_ia' }, 'balcao', 'Operadora', columns.find((column) => column.automationKey === 'balcao'));
  assert.equal(toAi.service, 'resume_ai');
  assert.equal(toAgent.service, 'conversation_assigned');
});

test('movimento pendente reaplicado em coluna do mapa usa o dono da coluna', () => {
  const columns = eventsToKanban([], slug, [], roleConfig);
  const roles = columns[0].kanbanRoles;
  assert.equal(placeKanbanCard({ id: 'c', ownerKind: 'agent', owner: 'Ana' }, 'triagem_humana', 'Triagem humana', roles).ownerKind, 'none');
  assert.equal(placeKanbanCard({ id: 'c', ownerKind: 'agent', owner: 'Ana' }, 'atendimento_ia', 'Atendimento IA', roles).ownerKind, 'ai');
  assert.equal(placeKanbanCard({ id: 'c', ownerKind: 'agent', owner: 'Ana' }, 'atendimento_ia', 'Atendimento IA').ownerKind, 'agent');
});

test('quadro sem mapa não ganha atributo novo nas colunas', () => {
  const columns = eventsToKanban([], slug, [], { board: { settings: null }, columns: BOARDS[slug] });
  assert.ok(columns.every((column) => !Object.prototype.hasOwnProperty.call(column, 'kanbanRoles')));
});
