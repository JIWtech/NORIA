import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DASHBOARD_PERIODS,
  DEFAULT_DASHBOARD_PERIOD,
  buildDashboardView,
  buildSparklinePaths,
  formatResponseTime,
  getPeriodQuery,
} from '../../src/features/dashboard/utils/activityData.js';

// Resposta da função dashboard_period_metrics (supabase/migrations/20261214160000_dashboard_period_metrics.sql).
function metrics(overrides = {}) {
  return {
    conversations: 0,
    ai_handled: 0,
    ai_replied: 0,
    qualified: 0,
    scheduled: 0,
    first_response_avg_seconds: null,
    first_response_samples: 0,
    first_started_at: null,
    hours: Array(24).fill(0),
    series: [],
    ...overrides,
  };
}

const NOW = new Date(2026, 11, 14, 15, 30);

test('o filtro tem Hoje, 7, 14 e 30 dias e Desde sempre, com 7 dias de padrão', () => {
  assert.deepEqual(DASHBOARD_PERIODS.map((period) => period.label), ['Hoje', '7 dias', '14 dias', '30 dias', 'Desde sempre']);
  assert.equal(DEFAULT_DASHBOARD_PERIOD, '7d');
});

test('o período começa à meia-noite local e Desde sempre não tem início', () => {
  assert.deepEqual(getPeriodQuery('today', NOW), { since: new Date(2026, 11, 14), bucket: 'hour' });
  assert.deepEqual(getPeriodQuery('7d', NOW), { since: new Date(2026, 11, 8), bucket: 'day' });
  assert.deepEqual(getPeriodQuery('14d', NOW), { since: new Date(2026, 11, 1), bucket: 'day' });
  assert.deepEqual(getPeriodQuery('30d', NOW), { since: new Date(2026, 10, 15), bucket: 'day' });
  assert.deepEqual(getPeriodQuery('all', NOW), { since: null, bucket: 'day' });
  assert.deepEqual(getPeriodQuery('desconhecido', NOW), getPeriodQuery('7d', NOW));
});

test('sem os números do período (função fora do ar), não há o que mostrar', () => {
  assert.equal(buildDashboardView(null, '7d', NOW), null);
});

test('cards, funil e Quem atende vêm dos números do período', () => {
  const view = buildDashboardView(metrics({
    conversations: 10, ai_handled: 4, ai_replied: 8, qualified: 3, scheduled: 1, first_response_avg_seconds: 42,
  }), '7d', NOW);

  assert.deepEqual(view.cards, { conversations: 10, aiSharePct: 40, averageFirstResponseSeconds: 42, qualifiedLeads: 3 });
  assert.deepEqual(view.funnel.map((step) => [step.label, step.count, step.widthPct]), [
    ['Novos contatos', 10, 100],
    ['Qualificação IA', 8, 80],
    ['Qualificados', 3, 30],
    ['Agendados', 1, 10],
  ]);
  assert.equal(view.whoAttends.total, 10);
  assert.equal(view.whoAttends.iaCount, 4);
  assert.equal(view.whoAttends.humanCount, 6);
  assert.equal(view.whoAttends.iaPct, 40);
  assert.ok(view.whoAttends.iaStrokeDash > 0 && view.whoAttends.humanStrokeDash > 0);
});

test('período sem conversas fica zerado, sem donut nem barras cheias', () => {
  const view = buildDashboardView(metrics(), 'today', NOW);
  assert.deepEqual(view.cards, { conversations: 0, aiSharePct: 0, averageFirstResponseSeconds: null, qualifiedLeads: 0 });
  assert.deepEqual(view.funnel.map((step) => step.widthPct), [0, 0, 0, 0]);
  assert.equal(view.whoAttends.iaPct, 0);
  assert.equal(view.whoAttends.iaStrokeDash, 0);
  assert.equal(view.whoAttends.humanStrokeDash, 0);
  assert.equal(view.peak.primaryPeak.value, 0);
  assert.equal(view.peak.secondaryPeak, null);
  assert.equal(view.peak.averageHourly, 0);
});

test('horários de pico mostram as 24 horas, os dois picos e a média por hora do período', () => {
  const hours = Array(24).fill(0);
  hours[0] = 1;
  hours[11] = 5;
  hours[16] = 2;
  hours[23] = 1;
  const view = buildDashboardView(metrics({ conversations: 168, hours }), '7d', NOW);

  assert.equal(view.peak.points.length, 24);
  assert.deepEqual(view.peak.points[11], { hour: '11', value: 5, heightPct: 100 });
  assert.deepEqual(view.peak.points[0], { hour: '00', value: 1, heightPct: 20 });
  assert.deepEqual(view.peak.points[5], { hour: '05', value: 0, heightPct: 0 });
  assert.deepEqual(view.peak.primaryPeak, view.peak.points[11]);
  assert.deepEqual(view.peak.secondaryPeak, view.peak.points[16]);
  // 168 conversas em 7 dias = 1 por hora (regressão A8: não multiplicar pelos dias).
  assert.equal(view.peak.averageHourly, 1);
  assert.equal(buildDashboardView(metrics({ conversations: 720, hours }), '30d', NOW).peak.averageHourly, 1);
  assert.equal(buildDashboardView(metrics({ conversations: 24, hours }), 'today', NOW).peak.averageHourly, 1);
});

test('em Desde sempre, a média por hora conta os dias desde a primeira conversa', () => {
  const view = buildDashboardView(metrics({
    conversations: 240,
    first_started_at: new Date(2026, 11, 5, 10).toISOString(),
  }), 'all', NOW);
  assert.equal(view.peak.averageHourly, 1);
});

test('as linhas dos cards seguem o período dia a dia, com zero nos dias sem conversa', () => {
  const view = buildDashboardView(metrics({
    conversations: 6,
    series: [
      { bucket: '2026-12-09', conversations: 4, ai_handled: 1, qualified: 2, response_total: 90, response_samples: 3 },
      { bucket: '2026-12-14', conversations: 2, ai_handled: 2, qualified: 0, response_total: 0, response_samples: 0 },
    ],
  }), '7d', NOW);

  assert.deepEqual(view.trend, {
    conversations: [0, 4, 0, 0, 0, 0, 2],
    aiShare: [0, 25, 0, 0, 0, 0, 100],
    responseSeconds: [0, 30, 0, 0, 0, 0, 0],
    qualified: [0, 2, 0, 0, 0, 0, 0],
  });
});

test('em Hoje, as linhas vão hora a hora até a hora atual', () => {
  const view = buildDashboardView(metrics({
    conversations: 1,
    series: [{ bucket: '2026-12-14T09', conversations: 1, ai_handled: 1, qualified: 1, response_total: 12, response_samples: 1 }],
  }), 'today', NOW);

  assert.equal(view.trend.conversations.length, 16);
  assert.equal(view.trend.conversations[9], 1);
  assert.equal(view.trend.responseSeconds[9], 12);
});

test('em Desde sempre, as linhas começam no dia da primeira conversa', () => {
  const view = buildDashboardView(metrics({
    conversations: 3,
    first_started_at: new Date(2026, 11, 12, 8).toISOString(),
    series: [{ bucket: '2026-12-12', conversations: 3, ai_handled: 3, qualified: 1, response_total: 0, response_samples: 0 }],
  }), 'all', NOW);
  assert.deepEqual(view.trend.conversations, [3, 0, 0]);
  assert.deepEqual(buildDashboardView(metrics(), 'all', NOW).trend.conversations, []);
});

test('o tempo de resposta passa para minutos e horas quando cresce', () => {
  assert.equal(formatResponseTime(null), '—');
  assert.equal(formatResponseTime(42), '42s');
  assert.equal(formatResponseTime(60), '1min');
  assert.equal(formatResponseTime(200), '3min 20s');
  assert.equal(formatResponseTime(5400), '1h 30min');
});

test('sparkline reflete a série recebida', () => {
  const flat = buildSparklinePaths([0, 0, 0]);
  const rising = buildSparklinePaths([0, 1, 3]);

  assert.notEqual(flat.line, rising.line);
  assert.match(rising.line, /^M /);
  assert.match(rising.area, /Z$/);
  assert.equal(buildSparklinePaths([]).isZero, true);
});
