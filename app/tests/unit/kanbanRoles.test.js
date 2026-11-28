import test from 'node:test';
import assert from 'node:assert/strict';
import {
  KANBAN_ROLES, candidatesForRole, detectKanbanRole, readBoardKanbanRoles,
} from '../../src/services/kanban/kanbanRoles.js';
import { conversationKanbanCandidates } from '../../src/services/kanban/cardRouting.js';
import { BOARDS, CASES, makeEvents } from '../fixtures/kanbanPlacementCases.js';

const columns = BOARDS.ic_salon.map((column) => ({ ...column, automationKey: column.automation_key, title: column.name }));

test('detecta o papel a partir dos campos técnicos do evento', () => {
  const role = (fields, ctx = {}) => detectKanbanRole({ created_at: new Date().toISOString(), ...fields }, { columns, ...ctx }).role;
  assert.equal(role({ service: 'conversation_closed' }), 'closed');
  assert.equal(role({ service: 'conversation_closed', raw_payload: { close_reason: 'no_show' } }), 'no_show');
  assert.equal(role({ service: 'pagamento_sinal' }), 'payment_review');
  assert.equal(role({ service: 'pagamento_sinal' }, { paymentResolved: true }), 'ai_active');
  assert.equal(role({ stage: 'x' }, { humanStage: 'aguardando_humano' }), 'human_waiting');
  assert.equal(role({ stage: 'x' }, { humanStage: 'com_humano' }), 'human_assigned');
  assert.equal(role({ sender_type: 'system', service: 'technical_error' }), 'technical_review');
  assert.equal(role({ stage: 'Agendamento confirmado' }), 'appointment_confirmed');
  assert.equal(role({ stage: 'Conversas IA', direction: 'outbound' }, { waitingForFollowUp: true }), 'follow_up_waiting');
  // "Qualificacao" é alias de conversas_andamento: sem coluna própria, cai na IA (ou fica parado em tempo real).
  assert.equal(role({ stage: 'Qualificacao' }, { direction: 'inbound', isFirstContact: true }), 'first_contact');
  assert.equal(role({ stage: 'Qualificacao' }, { direction: 'outbound' }), 'ai_active');
  assert.equal(role({ stage: 'Qualificacao' }, { live: true }), 'keep');
  // Etiqueta de coluna da IA ("Conversas IA") é o papel da IA, guardando a etiqueta para manter a ordem de antes.
  assert.deepEqual(detectKanbanRole({ stage: 'Conversas IA' }, { columns, direction: 'outbound' }),
    { role: 'ai_active', labelledKey: 'conversas_ia' });
  assert.deepEqual(detectKanbanRole({ stage: 'Conversas IA' }, { columns, direction: 'inbound', isFirstContact: true }),
    { role: 'first_contact', labelledKey: 'conversas_ia' });
  assert.deepEqual(detectKanbanRole({ stage: 'Conversas IA' }, { columns, live: true }),
    { role: 'ai_active', labelledKey: 'conversas_ia', live: true });
  // Etiqueta técnica sem coluna no quadro ("Pipeline", "Buffering") também é IA; em tempo real não move.
  assert.deepEqual(detectKanbanRole({ stage: 'Pipeline' }, { columns, direction: 'inbound' }),
    { role: 'ai_active', labelledKey: 'pipeline' });
  assert.equal(detectKanbanRole({ stage: 'Buffering' }, { columns, live: true }).role, 'keep');
  // Etiqueta com coluna própria no quadro vai direto para ela.
  const withProducts = [...columns, { automationKey: 'produtos_apresentados', title: 'Produtos apresentados' }];
  assert.deepEqual(detectKanbanRole({ stage: 'Produtos apresentados' }, { columns: withProducts, direction: 'outbound' }),
    { role: 'labelled_stage', stageKey: 'produtos_apresentados' });
  // Sem lista de colunas, mantém a regra antiga.
  assert.deepEqual(detectKanbanRole({ stage: 'Pipeline' }, { direction: 'inbound' }),
    { role: 'labelled_stage', stageKey: 'pipeline' });
});

test('papel com etiqueta mantém a ordem antiga sem mapa e põe a coluna do mapa na frente', () => {
  assert.deepEqual(candidatesForRole({ role: 'ai_active', labelledKey: 'pipeline' }),
    ['pipeline', 'conversas_ia', 'conversas_andamento', 'novas_conversas']);
  assert.deepEqual(candidatesForRole({ role: 'ai_active', labelledKey: 'conversas_ia', live: true }), ['conversas_ia']);
  assert.deepEqual(candidatesForRole({ role: 'ai_active', labelledKey: 'conversas_ia', live: true }, { ai_active: ['atendimento_ia'] }),
    ['atendimento_ia', 'conversas_ia']);
  assert.deepEqual(candidatesForRole({ role: 'first_contact', labelledKey: 'conversas_ia' }, { first_contact: ['entrada'] }),
    ['entrada', 'conversas_ia', 'conversas_andamento', 'novas_conversas']);
});

test('conversa parada além do limite vira abandonada só quando o quadro tem a coluna', () => {
  const old = { stage: 'Conversas IA', created_at: new Date(Date.now() - 30 * 3600000).toISOString() };
  assert.equal(detectKanbanRole(old, { columns, direction: 'outbound' }).role, 'abandoned');
  const withoutColumn = columns.filter((column) => column.automationKey !== 'conversas_abandonadas');
  assert.equal(detectKanbanRole(old, { columns: withoutColumn, direction: 'outbound' }).role, 'ai_active');
});

// Listas de candidatos sem mapa, copiadas do roteamento anterior (cardRouting.conversationKanbanCandidates até 27/11).
// Ficam fixas aqui para que uma mudança no módulo apareça como diferença, e não suma nos dois lados da comparação.
const LEGACY_CANDIDATES = {
  closed: ['finalizadas', 'conversas_andamento'],
  no_show: ['nao_compareceu', 'finalizadas', 'conversas_andamento'],
  payment_review: ['verificar_sinal', 'aguardando_humano'],
  ai_resumed: ['conversas_ia', 'conversas_andamento', 'novas_conversas'],
  human_waiting: ['aguardando_humano', 'com_humano', 'conversas_humanos'],
  technical_review: ['aguardando_humano', 'conversas_humanos', 'com_humano'],
  sale_completed: ['finalizadas', 'conversas_andamento'],
  appointment_confirmed: ['agendamentos'],
  follow_up_waiting: ['follow_ups'],
  abandoned: ['conversas_abandonadas'],
  in_progress: ['conversas_andamento', 'conversas_ia'],
  first_contact: ['conversas_ia', 'novas_conversas', 'conversas_andamento'],
  ai_active: ['conversas_ia', 'conversas_andamento', 'novas_conversas'],
};

test('sem mapa, cada papel tem os mesmos candidatos do roteamento anterior', () => {
  for (const [role, expected] of Object.entries(LEGACY_CANDIDATES)) {
    assert.deepEqual(candidatesForRole({ role }), expected, role);
  }
  assert.deepEqual(candidatesForRole({ role: 'human_assigned', humanStage: 'com_humano' }), ['com_humano', 'conversas_humanos', 'aguardando_humano']);
  assert.deepEqual(candidatesForRole({ role: 'labelled_stage', stageKey: 'triagem' }), ['triagem', 'conversas_ia', 'conversas_andamento', 'novas_conversas']);
  assert.deepEqual(candidatesForRole({ role: 'labelled_stage', stageKey: 'triagem', live: true }), ['triagem']);
  assert.deepEqual(candidatesForRole({ role: 'keep' }), []);
});

test('o roteamento do painel delega ao módulo de papéis', () => {
  for (const name of Object.keys(CASES)) {
    const { incoming } = makeEvents('ic_salon', name);
    for (const live of [false, true]) {
      const ctx = { columns, direction: incoming.direction, live, isFirstContact: false };
      assert.deepEqual(conversationKanbanCandidates(incoming, ctx), candidatesForRole(detectKanbanRole(incoming, ctx)), `${name} live=${live}`);
    }
  }
});

test('o mapa do quadro coloca a coluna configurada na frente e mantém o padrão como reserva', () => {
  const roles = { human_waiting: 'triagem_humana', technical_review: ['revisao_tecnica', 'aguardando_humano'] };
  assert.deepEqual(candidatesForRole({ role: 'human_waiting' }, roles),
    ['triagem_humana', 'aguardando_humano', 'com_humano', 'conversas_humanos']);
  assert.deepEqual(candidatesForRole({ role: 'technical_review' }, roles),
    ['revisao_tecnica', 'aguardando_humano', 'conversas_humanos', 'com_humano']);
  assert.deepEqual(candidatesForRole({ role: 'closed' }, roles), ['finalizadas', 'conversas_andamento']);
});

test('papéis da IA sem coluna própria herdam a coluna de "IA ativa"', () => {
  const roles = { ai_active: ['atendimento_ia'] };
  assert.deepEqual(candidatesForRole({ role: 'ai_resumed' }, roles), ['atendimento_ia', 'conversas_ia', 'conversas_andamento', 'novas_conversas']);
  assert.deepEqual(candidatesForRole({ role: 'first_contact' }, roles), ['atendimento_ia', 'conversas_ia', 'novas_conversas', 'conversas_andamento']);
  assert.deepEqual(candidatesForRole({ role: 'in_progress' }, roles), ['atendimento_ia', 'conversas_andamento', 'conversas_ia']);
  // Papel com coluna própria não herda.
  assert.deepEqual(candidatesForRole({ role: 'first_contact' }, { ...roles, first_contact: ['entrada'] }),
    ['entrada', 'conversas_ia', 'novas_conversas', 'conversas_andamento']);
  // Papel fora da IA não herda.
  assert.deepEqual(candidatesForRole({ role: 'closed' }, roles), ['finalizadas', 'conversas_andamento']);
});

test('"manter" nunca move o card, mesmo com mapa', () => {
  assert.deepEqual(candidatesForRole({ role: 'keep' }, { keep: 'conversas_ia' }), []);
});

test('a etapa com nome próprio não é sobrescrita pelo mapa', () => {
  assert.deepEqual(candidatesForRole({ role: 'labelled_stage', stageKey: 'produtos_apresentados' }, { labelled_stage: 'x' }),
    ['produtos_apresentados', 'conversas_ia', 'conversas_andamento', 'novas_conversas']);
});

test('lê o mapa do quadro e descarta entradas inválidas', () => {
  const board = { settings: { kanban_roles: {
    human_waiting: 'Aguardando Humano', closed: ['finalizadas', 7, ''], technical_review: 12,
    desconhecido: 'conversas_ia', keep: 'conversas_ia', labelled_stage: 'x',
  } } };
  assert.deepEqual(readBoardKanbanRoles(board), { human_waiting: ['aguardando_humano'], closed: ['finalizadas'] });
  assert.deepEqual(readBoardKanbanRoles(null), {});
  assert.deepEqual(readBoardKanbanRoles({ settings: { kanban_roles: 'x' } }), {});
});

test('a lista de papéis configuráveis é fechada', () => {
  assert.deepEqual([...KANBAN_ROLES].sort(), [
    'abandoned', 'ai_active', 'ai_resumed', 'appointment_confirmed', 'closed', 'first_contact', 'follow_up_waiting',
    'human_assigned', 'human_waiting', 'in_progress', 'no_show', 'payment_review', 'sale_completed', 'technical_review',
  ]);
});
