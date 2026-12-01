'use strict';
// Carregador comum do motor real e da EXT real. Sem rede: só monta e confere as funções.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { carregarFonteDoMotor, instanciarMotor, criarExecutorExt, SOBRESCRITAS_PADRAO, GLOBAIS_DE_ENTRADA } = require('../lib/motor.cjs');

const raiz = path.join(__dirname, '../../..');

test('carrega o motor real sem as funções que o simulador substitui', () => {
  const fonte = carregarFonteDoMotor({ raiz });
  for (const nome of SOBRESCRITAS_PADRAO) {
    assert.doesNotMatch(fonte, new RegExp('^(async )?function ' + nome + '\\(', 'm'), nome + ' deveria vir do simulador');
  }
  assert.match(fonte, /^async function runServicesTurnPrepare\(/m);
  assert.match(fonte, /^async function runRetailTurnPrepare\(/m);
  // Nada do que depende do nó do n8n ($json, this.helpers, return no topo) entra.
  assert.doesNotMatch(fonte, /^const inputJson = /m);
  assert.doesNotMatch(fonte, /^const helpers = this\.helpers/m);
});

test('instancia o motor com os globais do simulador e expõe as fases pedidas', () => {
  const fonte = carregarFonteDoMotor({ raiz });
  const globais = Object.fromEntries([...SOBRESCRITAS_PADRAO, ...GLOBAIS_DE_ENTRADA].map((nome) => [nome, undefined]));
  const motor = instanciarMotor(fonte, globais, ['runServicesTurnPrepare', 'runRetailTurnFinalize', 'turnPipelineFor']);
  assert.equal(typeof motor.runServicesTurnPrepare, 'function');
  assert.equal(typeof motor.runRetailTurnFinalize, 'function');
  assert.throws(() => instanciarMotor(fonte, globais, ['funcaoQueNaoExiste']), /SIM_MOTOR_SEM_FUNCAO:funcaoQueNaoExiste/);
  assert.throws(() => instanciarMotor(fonte, {}, ['runServicesTurnPrepare']), /SIM_MOTOR_SEM_GLOBAL/);
});

test('a EXT só lê, e só pela fonte do simulador', async () => {
  const lidas = [];
  const executar = criarExecutorExt({ codigo: 'return { json: { url: (await this.helpers.httpRequest({ url: $env.SUPABASE_URL + "/rest/v1/tenants?id=eq.1", method: "GET" })) } };',
    ler: async (url) => { lidas.push(url); return [{ id: '1' }]; }, env: { SUPABASE_URL: 'https://simulador.supabase.co' } });
  const saida = await executar({});
  assert.deepEqual(saida.json.url, [{ id: '1' }]);
  assert.equal(lidas.length, 1);
  const escreve = criarExecutorExt({ codigo: 'await this.helpers.httpRequest({ url: "https://simulador.supabase.co/rest/v1/x", method: "POST" }); return {};',
    ler: async () => [], env: {} });
  await assert.rejects(escreve({}), /SIM_EXT_TENTOU_ESCREVER/);
});
