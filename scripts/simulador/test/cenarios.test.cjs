'use strict';
// Formato dos cenários do comando único: cada turno é uma mensagem ou um lote; histórico opcional.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { lerCenarios } = require('../simular_tenant.cjs');

const arquivo = (conteudo) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-sim-cenarios-'));
  const caminho = path.join(dir, 'c.json');
  fs.writeFileSync(caminho, JSON.stringify(conteudo));
  return caminho;
};

test('mensagem solta vira turno de uma mensagem e lista vira lote', () => {
  const lidos = lerCenarios(arquivo({ a: ['oi', ['tem vaga?', 'e o preço?']], b: { historico: [['cliente', 'oi', 2]], turnos: ['olá'] } }));
  assert.deepEqual(lidos.a, { turnos: [['oi'], ['tem vaga?', 'e o preço?']], historico: [] });
  assert.deepEqual(lidos.b, { turnos: [['olá']], historico: [['cliente', 'oi', 2]] });
});

test('recusa cenário vazio ou com mensagem que não é texto', () => {
  assert.throws(() => lerCenarios(arquivo({ a: [] })), /SIM_CENARIO_INVALIDO:a/);
  assert.throws(() => lerCenarios(arquivo({ a: [1] })), /SIM_CENARIO_INVALIDO:a/);
  assert.throws(() => lerCenarios(arquivo({ a: [[]] })), /SIM_CENARIO_INVALIDO:a/);
});

// Horários livres fictícios devolvidos quando o motor consulta a agenda (a RPC real não roda no simulador).
test('disponibilidade opcional aceita só horários HH:mm', () => {
  const lidos = lerCenarios(arquivo({ a: { turnos: ['tem vaga hoje?'], disponibilidade: ['14:00', '15:30'] } }));
  assert.deepEqual(lidos.a, { turnos: [['tem vaga hoje?']], historico: [], disponibilidade: ['14:00', '15:30'] });
  assert.deepEqual(lerCenarios(arquivo({ a: { turnos: ['oi'], disponibilidade: [] } })).a.disponibilidade, []);
  assert.throws(() => lerCenarios(arquivo({ a: { turnos: ['oi'], disponibilidade: ['14h'] } })), /SIM_CENARIO_INVALIDO:a/);
  assert.throws(() => lerCenarios(arquivo({ a: { turnos: ['oi'], disponibilidade: '14:00' } })), /SIM_CENARIO_INVALIDO:a/);
});

test('pedidos opcionais: [nome, serviço, horas até o horário]; negativo é pedido vencido', () => {
  const lidos = lerCenarios(arquivo({ a: { turnos: ['oi'], pedidos: [['Maria Silva', 'Corte', -48]] } }));
  assert.deepEqual(lidos.a.pedidos, [['Maria Silva', 'Corte', -48]]);
  assert.throws(() => lerCenarios(arquivo({ a: { turnos: ['oi'], pedidos: [['Maria Silva', 'Corte']] } })), /SIM_CENARIO_INVALIDO:a/);
  assert.throws(() => lerCenarios(arquivo({ a: { turnos: ['oi'], pedidos: 'Maria' } })), /SIM_CENARIO_INVALIDO:a/);
});

test('os cenários dos tenants no repositório estão no formato', () => {
  const raiz = path.join(__dirname, '../../..');
  for (const [slug, tenant] of Object.entries(require('../tenants.cjs'))) {
    const lidos = lerCenarios(path.join(raiz, 'clients', tenant.pasta || slug, 'simulador', 'cenarios.json'));
    assert.ok(Object.keys(lidos).length > 0, slug);
  }
});
