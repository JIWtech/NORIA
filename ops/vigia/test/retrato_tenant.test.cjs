'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { montarRetrato, LIMITE_LINHAS } = require('../lib/retrato_tenant.cjs');

const AGORA = new Date('2026-12-11T15:00:00.000Z');
const TENANT_ID = '11111111-2222-3333-4444-555555555555';

function supabaseFalso(tabelas = {}, { falhar = new Set() } = {}) {
  const consultas = [];
  return {
    consultas,
    select: async (tabela, query) => {
      consultas.push({ tabela, query });
      if (falhar.has(tabela)) throw new Error(`Falha ao consultar Supabase (${tabela}): HTTP 400`);
      if (tabela === 'tenants') return query.includes('slug=eq.salon') ? [{ id: TENANT_ID, slug: 'salon' }] : [];
      return tabelas[tabela] || [];
    },
  };
}

test('toda consulta exceto tenants tem tenant_id=eq.<id>', async () => {
  const supabase = supabaseFalso();
  await montarRetrato({ supabase, slug: 'salon', agora: AGORA });
  const outras = supabase.consultas.filter((c) => c.tabela !== 'tenants');
  assert.deepEqual(
    outras.map((c) => c.tabela).sort(),
    ['appointments', 'channel_events', 'conversation_events', 'conversation_turn_queue', 'conversations', 'messages'],
  );
  for (const c of outras) {
    assert.ok(c.query.split('&').includes(`tenant_id=eq.${TENANT_ID}`), `${c.tabela} sem filtro de tenant`);
  }
});

test('periodo é limitado a 168 horas e no mínimo 1', async () => {
  const r = await montarRetrato({ supabase: supabaseFalso(), slug: 'salon', agora: AGORA, periodoHoras: 1000 });
  assert.equal(r.periodo.horas, 168);
  assert.equal(r.periodo.de, new Date(AGORA.getTime() - 168 * 3600 * 1000).toISOString());
  const r2 = await montarRetrato({ supabase: supabaseFalso(), slug: 'salon', agora: AGORA, periodoHoras: 0 });
  assert.equal(r2.periodo.horas, 1);
  const r3 = await montarRetrato({ supabase: supabaseFalso(), slug: 'salon', agora: AGORA });
  assert.equal(r3.periodo.horas, 24);
});

test('trechos de erro saem mascarados e no máximo 3', async () => {
  const erros = Array.from({ length: 5 }, (_, i) => ({
    created_at: '2026-12-11T12:00:00Z',
    ai_provider: 'gemini',
    ai_error: 'timeout',
    message_text: `cliente 552199403774${i} quer horário`,
  }));
  const r = await montarRetrato({ supabase: supabaseFalso({ channel_events: erros }), slug: 'salon', agora: AGORA });
  assert.equal(r.trechosErro.length, 3);
  for (const trecho of r.trechosErro) {
    assert.equal(/552199403774\d/.test(trecho), false);
    assert.match(trecho, /\*\*\*\*/);
  }
  assert.deepEqual(r.errosPorTipo, { ai_error: 5 });
});

test('contingência e entrega cancelada contam pelo tipo', async () => {
  const eventos = [
    { created_at: '2026-12-11T12:00:00Z', ai_provider: 'services_contingency', ai_error: '', message_text: null },
    { created_at: '2026-12-11T12:00:00Z', ai_provider: 'services_delivery_cancelled', ai_error: '', message_text: null },
  ];
  const r = await montarRetrato({ supabase: supabaseFalso({ channel_events: eventos }), slug: 'salon', agora: AGORA });
  assert.deepEqual(r.errosPorTipo, { services_contingency: 1, services_delivery_cancelled: 1 });
});

test('slug desconhecido lança TENANT_DESCONHECIDO', async () => {
  await assert.rejects(
    () => montarRetrato({ supabase: supabaseFalso(), slug: 'outro', agora: AGORA }),
    (erro) => erro.code === 'TENANT_DESCONHECIDO',
  );
  await assert.rejects(
    () => montarRetrato({ supabase: supabaseFalso(), slug: 'Salon; drop', agora: AGORA }),
    (erro) => erro.code === 'TENANT_DESCONHECIDO',
  );
});

test('limite atingido marca truncado', async () => {
  const muitas = Array.from({ length: LIMITE_LINHAS }, () => ({ created_at: '2026-12-11T12:00:00Z', direction: 'inbound' }));
  const r = await montarRetrato({ supabase: supabaseFalso({ messages: muitas }), slug: 'salon', agora: AGORA });
  assert.equal(r.truncado, true);
  const r2 = await montarRetrato({ supabase: supabaseFalso(), slug: 'salon', agora: AGORA });
  assert.equal(r2.truncado, false);
});

test('agrupa por dia em UTC-3', async () => {
  const mensagens = [
    { created_at: '2026-12-11T01:00:00Z', direction: 'inbound' },
    { created_at: '2026-12-11T12:00:00Z', direction: 'outbound' },
    { created_at: '2026-12-11T12:30:00Z', direction: 'internal' },
  ];
  const conversas = [{ created_at: '2026-12-11T02:59:00Z' }, { created_at: '2026-12-11T03:00:00Z' }];
  const r = await montarRetrato({
    supabase: supabaseFalso({ messages: mensagens, conversations: conversas }),
    slug: 'salon',
    agora: AGORA,
  });
  assert.deepEqual(r.mensagensPorDia, {
    '2026-12-10': { entrada: 1, saida: 0 },
    '2026-12-11': { entrada: 0, saida: 1 },
  });
  assert.deepEqual(r.conversasPorDia, { '2026-12-10': 1, '2026-12-11': 1 });
});

test('agenda indisponível vira null e o resto continua', async () => {
  const r = await montarRetrato({
    supabase: supabaseFalso({ appointments: [] }, { falhar: new Set(['appointments']) }),
    slug: 'salon',
    agora: AGORA,
  });
  assert.equal(r.agendamentosCriados, null);
  assert.equal(r.tenant, 'salon');
});

test('casos do vigia e publicações recentes vêm do estado, só do tenant', async () => {
  const estado = {
    correcoes: [
      { codigo: 'AB2C', tenant: 'salon', status: 'pendente', criadaEm: '2026-12-11T10:00:00Z' },
      { codigo: 'CD3E', tenant: 'salon', status: 'publicada', criadaEm: '2026-12-10T10:00:00Z', concluidaEm: '2026-12-11T09:00:00Z' },
      { codigo: 'EF4G', tenant: 'nubia', status: 'pendente', criadaEm: '2026-12-11T10:00:00Z' },
    ],
  };
  const r = await montarRetrato({
    supabase: supabaseFalso({
      conversation_events: [{ event_type: 'handoff', created_at: '2026-12-11T10:00:00Z' }, { event_type: 'handoff', created_at: '2026-12-11T11:00:00Z' }],
      conversation_turn_queue: [{ phase: 'review' }],
      appointments: [{ created_at: '2026-12-11T10:00:00Z' }],
    }),
    slug: 'salon',
    agora: AGORA,
    estado,
  });
  assert.deepEqual(r.casosVigia, [{ codigo: 'AB2C', status: 'pendente', criadaEm: '2026-12-11T10:00:00Z' }]);
  assert.deepEqual(r.publicacoesRecentes, [{ codigo: 'CD3E', concluidaEm: '2026-12-11T09:00:00Z' }]);
  assert.deepEqual(r.eventosPorTipo, { handoff: 2 });
  assert.equal(r.turnosEmRevisao, 1);
  assert.equal(r.agendamentosCriados, 1);
});

test('ficha e marcas entram quando disponíveis; falha na ficha vira null', async () => {
  const marcas = { 'no-ar/wf1': 'abc' };
  const r = await montarRetrato({
    supabase: supabaseFalso(), slug: 'salon', agora: AGORA, marcas,
    montarFichaFn: ({ slug }) => ({ slug, simulavel: true }),
    repoDir: '/repo',
  });
  assert.deepEqual(r.marcas, marcas);
  assert.deepEqual(r.ficha, { slug: 'salon', simulavel: true });
  const r2 = await montarRetrato({
    supabase: supabaseFalso(), slug: 'salon', agora: AGORA,
    montarFichaFn: () => { throw new Error('x'); },
  });
  assert.equal(r2.ficha, null);
});
