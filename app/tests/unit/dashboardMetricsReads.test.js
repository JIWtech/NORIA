import test from 'node:test';
import assert from 'node:assert/strict';

import { loadDashboardPeriodMetrics } from '../../src/services/dashboard/dashboardMetricsReads.js';

function fakeClient(result) {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push([name, args]);
      return result;
    },
  };
}

test('pede os números do período à função do banco', async () => {
  const client = fakeClient({ data: { conversations: 3 }, error: null });
  const data = await loadDashboardPeriodMetrics(client, {
    tenantSlug: 'clinica',
    since: new Date('2026-12-08T03:00:00Z'),
    timeZone: 'America/Sao_Paulo',
    bucket: 'day',
  });

  assert.deepEqual(data, { conversations: 3 });
  assert.deepEqual(client.calls, [['dashboard_period_metrics', {
    p_tenant_slug: 'clinica',
    p_since: '2026-12-08T03:00:00.000Z',
    p_time_zone: 'America/Sao_Paulo',
    p_bucket: 'day',
  }]]);
});

test('Desde sempre vai sem data de início', async () => {
  const client = fakeClient({ data: {}, error: null });
  await loadDashboardPeriodMetrics(client, { tenantSlug: 'clinica', since: null, timeZone: 'America/Sao_Paulo', bucket: 'day' });
  assert.equal(client.calls[0][1].p_since, null);
});

test('erro do banco sobe para a tela; sem cliente ou sem empresa nem consulta', async () => {
  const denied = fakeClient({ data: null, error: new Error('Dashboard access denied') });
  await assert.rejects(
    loadDashboardPeriodMetrics(denied, { tenantSlug: 'outra', since: null, timeZone: 'UTC', bucket: 'day' }),
    /access denied/,
  );

  await assert.rejects(loadDashboardPeriodMetrics(null, { tenantSlug: 'clinica' }), /Supabase/);
  const unused = fakeClient({ data: {}, error: null });
  await assert.rejects(loadDashboardPeriodMetrics(unused, { tenantSlug: ' ' }), /Tenant/);
  assert.equal(unused.calls.length, 0);
});
