'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  applySalonRoute,
  configuredSalonId,
  configuredTenantRoutes,
  salonEngineExpression,
  singleEngine,
} = require('./conversation_route.cjs');
const { TENANT_PROFILES } = require('./tenant_profiles.cjs');

const SHARED_ID = 'mlKNPv862H2g3Gap';
const SALON_ID = TENANT_PROFILES.ic_salon.workflow_id;
const RHARO_ID = TENANT_PROFILES.rharo.workflow_id;
const EXPECTED_PUBLISHED = '={{ $json.tenant_id === \'76aff8a0-0466-42b9-a80d-db186ff3d8bd\' && $json.tenant_slug === \'ic_salon\' && $json.instance === \'ic_saloon\' ? "yxdKP0PeskDMUFSo" : $json.tenant_id === \'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3\' && $json.tenant_slug === \'rharo\' && $json.instance === \'testes\' ? "dH6kDxJtiAIKjK0r" : "mlKNPv862H2g3Gap" }}';

const makeWorkflow = (value = SHARED_ID) => {
  const target = {
    name: singleEngine, type: 'n8n-nodes-base.executeWorkflow',
    parameters: { mode: 'each', workflowId: { __rl: true, mode: 'id', value, cachedResultUrl: '/workflow/' + value },
      options: { waitForSubWorkflow: true } },
  };
  const otherNode = { name: 'CORE | Preparar resposta', parameters: { workflowId: { value: SHARED_ID } } };
  return { nodes: [target, otherNode], connections: { teste: { main: [[]] } } };
};

test('entrada e recuperação compartilham o destino e a identidade completa limita o desvio ao salão', () => {
  const salon = { tenant_id: '76aff8a0-0466-42b9-a80d-db186ff3d8bd', tenant_slug: 'ic_salon', instance: 'ic_saloon' };
  const workflow = makeWorkflow('shared');
  const target = workflow.nodes[0];
  const before = structuredClone(workflow);
  applySalonRoute(workflow, 'shared', 'salon');
  const expression = target.parameters.workflowId.value;
  const choose = new Function('$json', 'return ' + expression.slice(3, -2));
  assert.equal(choose(salon), 'salon');
  assert.equal(choose({ ...salon, recovered: true }), 'salon');
  for (const change of [{ tenant_id: 'other' }, { tenant_slug: 'royal_4x4' }, { instance: 'other' }]) {
    assert.equal(choose({ ...salon, ...change }), 'shared');
  }
  assert.equal(configuredSalonId(workflow), 'salon');
  const once = structuredClone(workflow);
  applySalonRoute(workflow, 'shared', 'salon');
  assert.deepEqual(workflow, once);
  assert.deepEqual(workflow.nodes[1], before.nodes[1]);
  assert.deepEqual(workflow.connections, before.connections);
});

test('seletor com lista de rotas (Salon + Rharo) gera expressão idêntica à publicada no n8n', () => {
  const routes = [TENANT_PROFILES.ic_salon, TENANT_PROFILES.rharo];
  const expression = salonEngineExpression(SHARED_ID, routes);
  assert.equal(expression, EXPECTED_PUBLISHED);

  const choose = new Function('$json', 'return ' + expression.slice(3, -2));
  const salon = { tenant_id: TENANT_PROFILES.ic_salon.tenant_id, tenant_slug: 'ic_salon', instance: 'ic_saloon' };
  const rharo = { tenant_id: TENANT_PROFILES.rharo.tenant_id, tenant_slug: 'rharo', instance: 'testes' };
  assert.equal(choose(salon), SALON_ID);
  assert.equal(choose(rharo), RHARO_ID);
  assert.equal(choose({ ...rharo, recovered: true }), RHARO_ID);
  for (const mismatch of [
    { ...rharo, tenant_id: salon.tenant_id },
    { ...rharo, tenant_slug: 'ic_salon' },
    { ...rharo, instance: 'ic_saloon' },
    { ...rharo, instance: 'outra' },
    {},
  ]) {
    assert.equal(choose(mismatch), SHARED_ID, JSON.stringify(mismatch));
  }
});

test('expressão antiga só com o Salon é reconhecida e atualizada para Salon + Rharo', () => {
  const legacyExpression = salonEngineExpression(SHARED_ID, SALON_ID);
  const workflow = makeWorkflow(legacyExpression);
  assert.equal(configuredSalonId(workflow), SALON_ID);

  applySalonRoute(workflow, SHARED_ID, [TENANT_PROFILES.ic_salon, TENANT_PROFILES.rharo]);
  assert.equal(workflow.nodes[0].parameters.workflowId.value, EXPECTED_PUBLISHED);
  assert.equal(configuredSalonId(workflow), SALON_ID);
  assert.equal(configuredTenantRoutes(workflow).routes.length, 2);

  // Idempotente após atualização.
  const once = structuredClone(workflow);
  applySalonRoute(workflow, SHARED_ID, [TENANT_PROFILES.ic_salon, TENANT_PROFILES.rharo]);
  assert.deepEqual(workflow, once);
});

test('detecção de drift e validação de IDs rejeitam expressões desconhecidas ou inválidas', () => {
  for (const unknown of [
    '={{ $json.tenant_slug === \'ic_salon\' ? "yxdKP0PeskDMUFSo" : "mlKNPv862H2g3Gap" }}',
    '={{ $json.tenant_id === "76aff8a0-0466-42b9-a80d-db186ff3d8bd" ? "yxdKP0PeskDMUFSo" : "mlKNPv862H2g3Gap" }}',
    '={{ invalid }}',
  ]) {
    const wf = makeWorkflow(unknown);
    assert.throws(() => configuredSalonId(wf), /IC_SALON_ROUTE_EXPRESSION_DRIFT/);
    assert.throws(() => applySalonRoute(wf, SHARED_ID, [TENANT_PROFILES.ic_salon, TENANT_PROFILES.rharo]), /IC_SALON_ROUTE_EXPRESSION_DRIFT/);
  }
  const wrongShared = makeWorkflow('={{ $json.tenant_id === \'76aff8a0-0466-42b9-a80d-db186ff3d8bd\' && $json.tenant_slug === \'ic_salon\' && $json.instance === \'ic_saloon\' ? "yxdKP0PeskDMUFSo" : "outro" }}');
  assert.throws(() => applySalonRoute(wrongShared, SHARED_ID, [TENANT_PROFILES.ic_salon, TENANT_PROFILES.rharo]), /IC_SALON_ROUTE_DESTINATION_DRIFT/);
  const wrongDest = makeWorkflow('outroWorkflow');
  assert.throws(() => applySalonRoute(wrongDest, SHARED_ID, [TENANT_PROFILES.ic_salon, TENANT_PROFILES.rharo]), /IC_SALON_ROUTE_DESTINATION_DRIFT/);

  assert.throws(() => salonEngineExpression(SHARED_ID, []), /IC_SALON_ROUTE_INVALID_WORKFLOW_IDS/);
  assert.throws(() => salonEngineExpression(SHARED_ID, [{ ...TENANT_PROFILES.rharo, workflow_id: SHARED_ID }]), /IC_SALON_ROUTE_INVALID_WORKFLOW_IDS/);
  assert.throws(() => salonEngineExpression(SHARED_ID, [TENANT_PROFILES.ic_salon, TENANT_PROFILES.ic_salon]), /IC_SALON_ROUTE_INVALID_WORKFLOW_IDS/);
});
