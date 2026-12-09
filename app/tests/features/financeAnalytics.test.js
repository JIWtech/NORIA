import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appointmentBucket, appointmentValue, buildFinanceAnalysis, normalizeSettings, pickGranularity, resolvePeriod, serviceKey,
} from '../../src/features/finance/utils/financeAnalytics.js';

const NOW = Date.parse('2026-12-08T15:00:00Z');
const item = (name, price, basis = 'catalogo', category = 'Cabelo') => ({ name, category, price_cents: price, basis });
const appt = (id, status, startsAt, items, extra = {}) => ({ id, status, starts_at: startsAt, created_at: startsAt, items, origin: 'ia', in_period: true, ...extra });

const report = (appointments, extra = {}) => ({
  timezone: 'America/Sao_Paulo',
  business_hours_known: true,
  period: { from: '2026-11-08T03:00:00Z', to: '2026-12-09T03:00:00Z' },
  settings: { attendance_rate: 80 },
  appointments,
  activity: [{ day: '2026-12-01', inbound: 10, ai_replies: 120, human_replies: 4, conversations: 6 }],
  responsiveness: { ai_median_seconds: 12, off_hours_inbound: 7, off_hours_conversations_answered: 3 },
  follow_up: { window_days: 7, sent: 10, replied: 4 },
  sales: { stages: {}, closed: [], hot_open: 0 },
  ...extra,
});

test('situação do agendamento: realizado, falta, cancelado, sem desfecho e futuro', () => {
  assert.equal(appointmentBucket({ status: 'completed' }, NOW), 'realizado');
  assert.equal(appointmentBucket({ status: 'confirmed', outcome: 'attended' }, NOW), 'realizado');
  assert.equal(appointmentBucket({ status: 'confirmed', outcome: 'no_show' }, NOW), 'falta');
  assert.equal(appointmentBucket({ status: 'cancelled' }, NOW), 'cancelado');
  assert.equal(appointmentBucket({ status: 'confirmed', starts_at: '2026-12-01T12:00:00Z' }, NOW), 'sem_desfecho');
  assert.equal(appointmentBucket({ status: 'pending_confirmation', starts_at: '2026-12-20T12:00:00Z' }, NOW), 'futuro');
  assert.equal(appointmentBucket({ status: 'algo_novo' }, NOW), 'outro');
});

test('valor do agendamento: catálogo e preço manual são estimados; ticket médio é projetado; sem preço não inventa', () => {
  const none = normalizeSettings({});
  const withTicket = normalizeSettings({ average_ticket_cents: 9000 });
  assert.deepEqual(appointmentValue({ items: [item('Corte', 14000), item('Escova', 5000, 'manual')] }, none), { cents: 19000, basis: 'manual', kind: 'estimado' });
  assert.deepEqual(appointmentValue({ items: [item('Corte', 14000)] }, none), { cents: 14000, basis: 'catalogo', kind: 'estimado' });
  assert.deepEqual(appointmentValue({ items: [] }, none), { cents: 0, basis: 'sem_valor', kind: 'estimado' });
  assert.deepEqual(appointmentValue({ items: [] }, withTicket), { cents: 9000, basis: 'ticket_medio', kind: 'projetado' });
  assert.deepEqual(appointmentValue({ items: [item('Corte', 14000), item('X', null, 'sem_preco')] }, none), { cents: 14000, basis: 'parcial', kind: 'estimado' });
  assert.deepEqual(appointmentValue({ items: [item('Corte', 14000), item('X', null, 'sem_preco')] }, withTicket), { cents: 23000, basis: 'ticket_medio', kind: 'projetado' });
});

test('premissas fora da faixa voltam ao padrão', () => {
  const s = normalizeSettings({ attendance_rate: 150, human_hours_per_day: 0, average_ticket_cents: '12000' });
  assert.equal(s.attendanceRate, 85);
  assert.equal(s.humanHoursPerDay, 8);
  assert.equal(s.averageTicketCents, 12000);
});

test('faturamento: realizado inteiro, sem desfecho pela taxa de comparecimento; perdas e agenda futura à parte', () => {
  const current = report([
    appt('a', 'completed', '2026-12-01T13:00:00Z', [item('Corte', 14000)]),
    appt('b', 'confirmed', '2026-12-05T13:00:00Z', [item('Corte', 10000)], { origin: 'painel' }),
    appt('c', 'cancelled', '2026-12-02T13:00:00Z', [item('Escova', 6000)]),
    appt('d', 'no_show', '2026-12-03T13:00:00Z', [item('Escova', 6000)]),
    appt('e', 'pending_confirmation', '2026-12-20T13:00:00Z', [item('Corte', 14000)], { in_period: false }),
  ]);
  const previous = report([appt('p', 'completed', '2026-11-01T13:00:00Z', [item('Corte', 11000)])]);
  const a = buildFinanceAnalysis(current, previous, {}, NOW);
  assert.equal(a.revenue.realizedCents, 14000);
  assert.equal(a.revenue.pendingCents, 8000);
  assert.equal(a.revenue.totalCents, 22000);
  assert.equal(a.revenue.kind, 'projetado', 'sem desfecho depende da premissa de comparecimento');
  assert.equal(a.revenue.cancelledCents, 6000);
  assert.equal(a.revenue.noShowCents, 6000);
  assert.equal(a.revenue.averageTicketCents, Math.round(22000 / 1.8));
  assert.deepEqual(a.forecast, { bookedCents: 14000, expectedCents: 11200, count: 1, kind: 'projetado' });
  assert.equal(a.comparison.previousCents, 11000);
  assert.equal(a.comparison.delta, 1);
  assert.deepEqual(a.byOrigin.map(o => [o.key, o.cents]), [['ia', 14000], ['painel', 8000]]);
  assert.equal(a.byService.length, 1);
  assert.equal(a.byService[0].label, 'Corte');
  assert.equal(a.rates.attendance, 1 / 3);
  assert.equal(a.funnel.find(step => step.bucket === 'futuro').count, 0, 'agenda fora do período não entra no funil');
  const sumSeries = a.series.reduce((acc, p) => acc + p.realizedCents + p.pendingCents, 0);
  assert.equal(sumSeries, 22000, 'a série soma o faturamento do período');
  assert.equal(a.series.length, 31, 'um ponto por dia, inclusive sem movimento');
});

test('filtros por origem e por serviço', () => {
  const current = report([
    appt('a', 'completed', '2026-12-01T13:00:00Z', [item('Corte', 14000), item('Escova', 6000)]),
    appt('b', 'completed', '2026-12-05T13:00:00Z', [item('Corte', 10000)], { origin: 'painel' }),
  ]);
  assert.equal(buildFinanceAnalysis(current, null, { origin: 'painel' }, NOW).revenue.totalCents, 10000);
  assert.equal(buildFinanceAnalysis(current, null, { service: serviceKey('ESCOVA') }, NOW).revenue.totalCents, 20000);
  const split = buildFinanceAnalysis(current, null, {}, NOW).byService;
  assert.deepEqual(split.map(s => [s.label, s.cents]), [['Corte', 24000], ['Escova', 6000]], 'o valor do agendamento é dividido pelo preço de cada serviço');
});

test('NORIA: fora do horário e follow-up sem contar duas vezes; horas da IA viram custo só com a premissa', () => {
  const rows = [
    appt('a', 'completed', '2026-12-01T13:00:00Z', [item('Corte', 10000)], { booked_off_hours: true, after_follow_up: true }),
    appt('b', 'completed', '2026-12-02T13:00:00Z', [item('Corte', 5000)], { booked_off_hours: false, after_follow_up: true }),
    appt('c', 'cancelled', '2026-12-02T13:00:00Z', [item('Corte', 5000)], { booked_off_hours: true }),
    appt('d', 'completed', '2026-12-02T13:00:00Z', [item('Corte', 7000)], { booked_off_hours: true, origin: 'painel' }),
  ];
  const plain = buildFinanceAnalysis(report(rows), null, {}, NOW).noria;
  assert.equal(plain.offHours.count, 1, 'só agendamento feito pela IA e não cancelado');
  assert.equal(plain.followUp.appointments, 2);
  assert.equal(plain.recoveredCents, 15000, 'o agendamento a conta uma vez só');
  assert.equal(plain.labor.hoursSaved, 4, '120 respostas × 2 min');
  assert.equal(plain.labor.laborSavedCents, null);
  assert.equal(plain.labor.needsCost, true);
  assert.equal(plain.followUp.replyRate, 0.4);
  const withCost = buildFinanceAnalysis(report(rows, { settings: { human_monthly_cost_cents: 352000, human_hours_per_day: 8 } }), null, {}, NOW).noria;
  assert.equal(withCost.labor.laborSavedCents, 8000, 'R$ 3.520 / (8 h × 22 dias) = R$ 20/h × 4 h');
  assert.equal(withCost.totalCents, 15000 + 8000);
});

test('vendas: fechamentos reais, valor e funil projetados pelo ticket médio', () => {
  const sales = { stages: { sales_closed: 2, sales_qualifying: 6, sales_new: 2 }, closed: [{ deposit_cents: 50000 }, { deposit_cents: 0 }], hot_open: 3 };
  const without = buildFinanceAnalysis(report([], { sales }), null, {}, NOW).sales;
  assert.equal(without.active, true);
  assert.equal(without.closedCount, 2);
  assert.equal(without.conversion, 0.2);
  assert.equal(without.depositsCents, 50000);
  assert.equal(without.closedValueCents, null);
  assert.equal(without.needsTicket, true);
  const withTicket = buildFinanceAnalysis(report([], { sales, settings: { average_ticket_cents: 8000000, sale_conversion_rate: 10 } }), null, {}, NOW).sales;
  assert.equal(withTicket.closedValueCents, 16000000);
  assert.equal(withTicket.pipelineCents, 2400000);
});

test('qualidade dos dados: serviços sem preço aparecem para o cliente cadastrar', () => {
  const a = buildFinanceAnalysis(report([
    appt('a', 'completed', '2026-12-01T13:00:00Z', [item('Massagem', null, 'sem_preco')]),
    appt('b', 'cancelled', '2026-12-01T13:00:00Z', [item('massagem', null, 'sem_preco')]),
  ]), null, {}, NOW);
  assert.deepEqual(a.dataQuality.unpricedServices, [{ key: 'massagem', name: 'Massagem', count: 2 }]);
  assert.equal(a.dataQuality.withoutValue, 2);
});

test('períodos: granularidade automática e período anterior do mesmo tamanho', () => {
  assert.equal(pickGranularity('2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z'), 'day');
  assert.equal(pickGranularity('2026-09-01T00:00:00Z', '2026-12-01T00:00:00Z'), 'week');
  assert.equal(pickGranularity('2025-12-01T00:00:00Z', '2026-12-01T00:00:00Z'), 'month');
  const p = resolvePeriod('30d', new Date(2026, 11, 8, 15));
  assert.equal(Date.parse(p.to) - Date.parse(p.from), 30 * 86400000);
  assert.equal(p.previousTo, p.from);
  assert.equal(Date.parse(p.from) - Date.parse(p.previousFrom), 30 * 86400000);
  const custom = resolvePeriod('custom', new Date(2026, 11, 8), { from: '2026-12-01', to: '2026-12-01' });
  assert.equal(Date.parse(custom.to) - Date.parse(custom.from), 86400000, 'um dia inteiro');
});
