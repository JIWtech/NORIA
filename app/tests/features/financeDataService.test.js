import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canSeeFinance, financeErrorMessage, formatMoneyInput, loadTenantModules, parseMoneyInput, saveFinanceSettings, saveServicePrice,
} from '../../src/services/finance/financeDataService.js';

const TENANT = '00000000-0000-0000-0000-0000000000a1';

function fakeClient(result = { data: [], error: null }) {
  const calls = [];
  const chain = table => {
    const call = { table, ops: [] };
    calls.push(call);
    const proxy = new Proxy({}, {
      get(_, op) {
        if (op === 'then') return (resolve, reject) => Promise.resolve(result).then(resolve, reject);
        return (...args) => { call.ops.push([op, ...args]); return proxy; };
      },
    });
    return proxy;
  };
  return { calls, from: chain, rpc: async (name, args) => { calls.push({ rpc: name, args }); return result; } };
}

test('menu do Financeiro: só dono e gerente, e só com o módulo ligado', () => {
  const on = new Set(['finance']);
  assert.equal(canSeeFinance('owner', on), true);
  assert.equal(canSeeFinance('admin', on), true);
  assert.equal(canSeeFinance('manager', on), true);
  assert.equal(canSeeFinance('agent', on), false);
  assert.equal(canSeeFinance('viewer', on), false);
  assert.equal(canSeeFinance('owner', new Set()), false);
  assert.equal(canSeeFinance('owner', undefined), false);
});

test('módulos: lê só os ligados da empresa; erro de leitura esconde o módulo', async () => {
  const client = fakeClient({ data: [{ module_key: 'finance', enabled: true }, { module_key: 'outro', enabled: false }], error: null });
  assert.deepEqual([...await loadTenantModules(client, TENANT)], ['finance']);
  assert.deepEqual(client.calls[0].ops.find(op => op[0] === 'eq'), ['eq', 'tenant_id', TENANT]);
  assert.deepEqual([...await loadTenantModules(fakeClient({ data: null, error: { message: 'x' } }), TENANT)], []);
  assert.deepEqual([...await loadTenantModules(null, TENANT)], []);
});

test('premissas: grava só os campos conhecidos, sempre com o tenant', async () => {
  const client = fakeClient({ error: null });
  await saveFinanceSettings(client, TENANT, { attendance_rate: 90, hacker: true, tenant_id: 'outro' });
  const upsert = client.calls[0].ops.find(op => op[0] === 'upsert');
  assert.deepEqual(upsert[1], { tenant_id: TENANT, attendance_rate: 90 });
  await assert.rejects(saveFinanceSettings(client, 'slug-nao-uuid', {}), /Empresa não identificada/);
});

test('preço manual: valida nome e preço; edição filtra pelo tenant', async () => {
  const client = fakeClient({ error: null });
  await assert.rejects(saveServicePrice(client, TENANT, { serviceName: ' ', priceCents: 100 }), /nome do serviço/);
  await assert.rejects(saveServicePrice(client, TENANT, { serviceName: 'Corte', priceCents: NaN }), /preço válido/);
  await saveServicePrice(client, TENANT, { id: 'p1', serviceName: ' Corte ', priceCents: 14000 });
  const ops = client.calls.at(-1).ops;
  assert.deepEqual(ops[0], ['update', { service_name: 'Corte', price_cents: 14000 }]);
  assert.ok(ops.some(op => op[0] === 'eq' && op[1] === 'tenant_id' && op[2] === TENANT));
});

test('valores digitados em reais viram centavos', () => {
  assert.equal(parseMoneyInput('R$ 1.234,56'), 123456);
  assert.equal(parseMoneyInput('140'), 14000);
  assert.equal(parseMoneyInput('140,5'), 14050);
  assert.equal(parseMoneyInput('1.500'), 150000);
  assert.equal(parseMoneyInput('99.90'), 9990);
  assert.equal(parseMoneyInput(''), null);
  assert.ok(Number.isNaN(parseMoneyInput('abc')));
  assert.equal(formatMoneyInput(123456), '1.234,56');
  assert.equal(formatMoneyInput(null), '');
});

test('mensagens de erro em português, sem detalhe técnico', () => {
  assert.match(financeErrorMessage({ message: 'FINANCE_FORBIDDEN' }), /não tem acesso/);
  assert.match(financeErrorMessage({ message: 'new row violates row-level security policy' }), /não tem acesso/);
  assert.match(financeErrorMessage({ message: 'violates check constraint' }), /fora da faixa/);
  assert.match(financeErrorMessage({ message: 'boom' }), /Não foi possível/);
});
