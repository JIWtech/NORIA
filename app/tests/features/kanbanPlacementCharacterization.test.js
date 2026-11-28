import test from 'node:test';
import assert from 'node:assert/strict';
import { eventsToKanban } from '../../src/services/kanban/eventsToKanban.js';
import { applyIncomingEventToKanban } from '../../src/services/kanban/applyIncomingEvent.js';
import { BOARDS, CASES, makeEvents } from '../fixtures/kanbanPlacementCases.js';

// Caracterização (27/11/2026): onde o card cai hoje nos quadros reais, para cada evento típico do CORE.
// A mudança para o mapa de papéis por quadro (docs/architecture/contrato_kanban_core_ext.md) não pode alterar
// nada disto enquanto o quadro não tiver mapa próprio. Se um valor mudar, a mudança precisa ser explícita.

const COMMON = {
  ia_respondeu: 'conversas_ia',
  turno_em_andamento: 'conversas_ia',
  agrupando_mensagens: 'conversas_ia',
  qualificacao: 'conversas_ia',
  transferencia_pela_ia: 'aguardando_humano',
  transferencia_pedida: 'aguardando_humano',
  atendente_assumiu: 'com_humano',
  resposta_manual: 'com_humano',
  erro_tecnico: 'aguardando_humano',
  sinal_informado: 'aguardando_humano',
  aguardando_sinal: 'conversas_ia',
  agendamento_confirmado: 'agendamentos',
  pedido_de_agendamento: 'conversas_ia',
  orcamento: 'conversas_ia',
  numero_comercial: 'conversas_ia',
  encerrada: 'finalizadas',
  reiniciada: 'finalizadas',
  falta: 'finalizadas',
  ia_retomou: 'conversas_ia',
};

const EXPECTED = {
  noria: COMMON,
  joyeria: COMMON,
  // Quadros com "Verificar Sinal" recebem o sinal; só o Salon tem "Não compareceu".
  ic_salon: { ...COMMON, sinal_informado: 'verificar_sinal', falta: 'nao_compareceu' },
  clinica_nubia_oficial: { ...COMMON, sinal_informado: 'verificar_sinal' },
};

const where = (columns) => columns.find((column) => column.cards.length)?.automationKey || null;

test('a caracterização cobre todos os casos em todos os quadros', () => {
  for (const slug of Object.keys(BOARDS)) {
    assert.deepEqual(Object.keys(EXPECTED[slug]).sort(), Object.keys(CASES).sort(), slug);
  }
});

for (const [slug, columns] of Object.entries(BOARDS)) {
  test(`coluna atual do card no quadro de ${slug}, na carga completa e em tempo real`, () => {
    const config = { columns };
    for (const name of Object.keys(CASES)) {
      const { initial, incoming } = makeEvents(slug, name);
      const loaded = where(eventsToKanban([initial, incoming], slug, [], config));
      const live = where(applyIncomingEventToKanban(eventsToKanban([initial], slug, [], config), incoming, slug));
      assert.equal(loaded, EXPECTED[slug][name], `${slug} / ${name} (carga)`);
      assert.equal(live, EXPECTED[slug][name], `${slug} / ${name} (tempo real)`);
    }
  });
}
