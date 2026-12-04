'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const servicos = require('../adaptadores/servicos.cjs');

// Caso de 04/12: o simulador montava context.settings só com a coluna settings, sem business_hours nem timezone. Em produção,
// loadTenantContext usa a linha inteira de tenant_settings; sem as colunas, o horário de funcionamento contava como não cadastrado
// e o aviso de fora do expediente nunca aparecia na simulação.
test('o contexto do motor de serviços usa a linha inteira de tenant_settings, como em produção', () => {
  const horario = { days: ['segunda'], start: '08:00', end: '18:00', timezone: 'America/Sao_Paulo' };
  const linha = { tenant_id: 't1', timezone: 'America/Sao_Paulo', business_hours: horario, settings: { business_facts: { name: 'Negócio' } } };
  const context = servicos.contextoDoMotor({ tenant: { id: 't1', slug: 'negocio' }, linhaSettings: () => linha });
  assert.deepEqual(context.tenant, { id: 't1', slug: 'negocio', name: 'Negócio' });
  assert.deepEqual(context.settings.business_hours, horario);
  assert.equal(context.settings.timezone, 'America/Sao_Paulo');
  assert.deepEqual(context.settings.settings, { business_facts: { name: 'Negócio' } });
  assert.equal(servicos.TABELAS_DA_COPIA.tenant_settings, '*', 'a cópia precisa trazer as colunas business_hours e timezone');
});

test('sem linha de settings, o contexto usa o slug como nome e settings vazio', () => {
  const context = servicos.contextoDoMotor({ tenant: { id: 't1', slug: 'negocio' }, linhaSettings: () => ({}) });
  assert.deepEqual(context.tenant, { id: 't1', slug: 'negocio', name: 'negocio' });
  assert.deepEqual(context.settings.settings, {});
});
