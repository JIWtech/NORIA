'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { prepararPatch, digest } = require('./publicacao_n8n.cjs');

// A chamada real usa um n8n inexistente: a trava precisa barrar antes de qualquer leitura.
test('nenhum publicador escreve no n8n sem NORIA_PUBLISH_AUTHORIZED=1', () => {
  const dir = path.resolve(__dirname, '..');
  const publishers = fs.readdirSync(dir).filter(name => /^publish_.*\.cjs$/.test(name));
  assert.ok(publishers.length >= 4);
  for (const name of publishers) {
    assert.match(fs.readFileSync(path.join(dir, name), 'utf8'), /apply'?\) (?:\{\s+)?exigirAutorizacao\(\)/, name);
  }
  const env = { ...process.env, N8N_API_URL: 'http://127.0.0.1:9', N8N_API_KEY: 'x' };
  delete env.NORIA_PUBLISH_AUTHORIZED;
  const out = spawnSync(process.execPath, [path.join(dir, 'publish_nubia_v2.cjs'), '--apply'], { env, encoding: 'utf8' });
  assert.notEqual(out.status, 0);
  assert.match(out.stderr + out.stdout, /NORIA_PUBLISH_AUTHORIZED/);
  // O publicador de nós montados escreve no apply e no rollback: os dois param na trava, antes de ler o plano.
  for (const mode of ['apply', 'rollback']) {
    const blocked = spawnSync(process.execPath, [path.join(dir, 'publicar_nos_montados.cjs'), mode, 'plano-inexistente.json', 'pasta-inexistente'], { env, encoding: 'utf8' });
    assert.notEqual(blocked.status, 0, mode);
    assert.match(blocked.stderr + blocked.stdout, /NORIA_PUBLISH_AUTHORIZED/, mode);
  }
});

// Fábrica de cenário base consistente entre base, local e live.
function criarCenario(overrides = {}) {
  const codigoAntigoA = 'return [{ json: { ok: 1 } }];';
  const codigoNovoA = 'return [{ json: { ok: 2 } }];';
  const codigoB = 'return [{ json: { b: true } }];';

  const base = {
    id: 'wf-1',
    name: 'Fluxo Principal',
    nodes: [
      { id: 'n1', name: 'Motor', type: 'n8n-nodes-base.code', parameters: { jsCode: codigoAntigoA, mode: 'runOnceForAllItems' } },
      { id: 'n2', name: 'Auxiliar', type: 'n8n-nodes-base.code', parameters: { jsCode: codigoB, mode: 'runOnceForAllItems' } },
    ],
    connections: {
      Motor: { main: [[{ node: 'Auxiliar', type: 'main', index: 0 }]] },
    },
    settings: { executionOrder: 'v1' },
  };

  const local = structuredClone(base);
  local.nodes[0].parameters.jsCode = codigoNovoA;

  const live = {
    ...structuredClone(base),
    active: true,
    versionId: 'v10',
    activeVersionId: 'v10',
    settings: { executionOrder: 'v1', timezone: 'America/Sao_Paulo' },
  };

  return {
    base: overrides.base ?? base,
    local: overrides.local ?? local,
    live: overrides.live ?? live,
    expectedVersion: 'expectedVersion' in overrides ? overrides.expectedVersion : 'v10',
    onlyNodes: overrides.onlyNodes,
    expectedNodeHashes: overrides.expectedNodeHashes,
    workflowId: overrides.workflowId ?? 'wf-1',
  };
}

test('prepararPatch aplica alteração de jsCode preservando configuração live e devolve hashes', () => {
  const cenario = criarCenario();
  const resultado = prepararPatch(cenario);

  assert.equal(resultado.changes.length, 1);
  assert.equal(resultado.changes[0].id, 'n1');
  assert.equal(resultado.changes[0].name, 'Motor');
  assert.equal(resultado.changes[0].oldSha256, digest('return [{ json: { ok: 1 } }];'));
  assert.equal(resultado.changes[0].newSha256, digest('return [{ json: { ok: 2 } }];'));

  // Preserva nome, settings e conexões live, atualizando apenas o jsCode alterado.
  assert.equal(resultado.body.name, 'Fluxo Principal');
  assert.deepEqual(resultado.body.settings, cenario.live.settings);
  assert.deepEqual(resultado.body.connections, cenario.live.connections);
  assert.equal(resultado.body.nodes[0].parameters.jsCode, 'return [{ json: { ok: 2 } }];');
  assert.equal(resultado.body.nodes[1].parameters.jsCode, 'return [{ json: { b: true } }];');
});

test('prepararPatch com onlyNodes aplica apenas os nós permitidos e tolera conexões extras fora do nó', () => {
  const cenario = criarCenario({ onlyNodes: ['Motor'] });
  cenario.live.nodes.push({ id: 'n3', name: 'WebhookExtra', type: 'n8n-nodes-base.webhook', parameters: {} });
  cenario.live.connections.WebhookExtra = { main: [[{ node: 'Auxiliar', type: 'main', index: 0 }]] };

  const resultado = prepararPatch(cenario);

  assert.equal(resultado.changes.length, 1);
  assert.equal(resultado.changes[0].name, 'Motor');
  assert.equal(resultado.body.nodes.length, 3);
  assert.equal(resultado.body.nodes[0].parameters.jsCode, 'return [{ json: { ok: 2 } }];');
});

test('prepararPatch sem expectedVersion aceita workflow live ativo e consistente', () => {
  const cenario = criarCenario({ expectedVersion: undefined });
  const resultado = prepararPatch(cenario);
  assert.equal(resultado.changes.length, 1);
});

test('VERSION_GUARD quando workflow live está inativo', () => {
  const cenario = criarCenario();
  cenario.live.active = false;
  assert.throws(() => prepararPatch(cenario), /VERSION_GUARD: wf-1/);
});

test('VERSION_GUARD quando versionId difere de activeVersionId', () => {
  const cenario = criarCenario();
  cenario.live.activeVersionId = 'v9';
  assert.throws(() => prepararPatch(cenario), /VERSION_GUARD: wf-1/);
});

test('VERSION_GUARD quando versionId difere de expectedVersion', () => {
  const cenario = criarCenario({ expectedVersion: 'v99' });
  assert.throws(() => prepararPatch(cenario), /VERSION_GUARD: wf-1/);
});

test('LIVE_CONNECTION_DRIFT quando conexões live diferem da base sem onlyNodes', () => {
  const cenario = criarCenario();
  cenario.live.connections = {};
  assert.throws(() => prepararPatch(cenario), /LIVE_CONNECTION_DRIFT: wf-1/);
});

test('NODE_ID_DRIFT quando local contém nó ausente na base', () => {
  const cenario = criarCenario();
  cenario.local.nodes[0].id = 'id-desconhecido';
  assert.throws(() => prepararPatch(cenario), /NODE_ID_DRIFT: id-desconhecido/);
});

test('NODE_ID_DRIFT quando nó live tem nome ou tipo diferente da base', () => {
  const cenario = criarCenario();
  cenario.live.nodes[0].name = 'MotorRenomeado';
  assert.throws(() => prepararPatch(cenario), /NODE_ID_DRIFT: n1/);

  const cenarioTipo = criarCenario();
  cenarioTipo.live.nodes[0].type = 'n8n-nodes-base.function';
  assert.throws(() => prepararPatch(cenarioTipo), /NODE_ID_DRIFT: n1/);
});

test('OUT_OF_SCOPE_LOCAL_CHANGE quando local altera propriedade fora de jsCode', () => {
  const cenario = criarCenario();
  cenario.local.nodes[0].parameters.mode = 'runOnceForEachItem';
  assert.throws(() => prepararPatch(cenario), /OUT_OF_SCOPE_LOCAL_CHANGE: Motor/);
});

test('OUT_OF_SCOPE_LOCAL_CODE_CHANGE quando local altera jsCode de nó fora de onlyNodes', () => {
  const cenario = criarCenario({ onlyNodes: ['Motor'] });
  cenario.local.nodes[1].parameters.jsCode = 'return [{ json: { alterado: true } }];';
  assert.throws(() => prepararPatch(cenario), /OUT_OF_SCOPE_LOCAL_CODE_CHANGE: Auxiliar/);
});

test('LIVE_NODE_CONNECTION_DRIFT quando conexões do nó permitido diferem no live com onlyNodes', () => {
  const cenario = criarCenario({ onlyNodes: ['Motor'] });
  cenario.live.connections.Motor = { main: [] };
  assert.throws(() => prepararPatch(cenario), /LIVE_NODE_CONNECTION_DRIFT: Motor/);
});

test('LIVE_CODE_DRIFT quando código live difere da base', () => {
  const cenario = criarCenario();
  cenario.live.nodes[0].parameters.jsCode = 'return [{ json: { editadoNoAr: true } }];';
  assert.throws(() => prepararPatch(cenario), /LIVE_CODE_DRIFT: Motor/);
});

test('LIVE_CODE_DRIFT respeita expectedNodeHashes quando coincide e rejeita quando diverge', () => {
  const cenario = criarCenario();
  const codigoEditadoLive = 'return [{ json: { hotfixLive: true } }];';
  cenario.live.nodes[0].parameters.jsCode = codigoEditadoLive;
  cenario.expectedNodeHashes = { Motor: digest(codigoEditadoLive) };

  const resultado = prepararPatch(cenario);
  assert.equal(resultado.changes.length, 1);

  cenario.expectedNodeHashes = { Motor: 'hash-errado' };
  assert.throws(() => prepararPatch(cenario), /LIVE_CODE_DRIFT: Motor/);
});

test('NODE_COUNT_OR_EMPTY_PATCH quando nenhum jsCode mudou', () => {
  const cenario = criarCenario();
  cenario.local.nodes[0].parameters.jsCode = cenario.base.nodes[0].parameters.jsCode;
  assert.throws(() => prepararPatch(cenario), /NODE_COUNT_OR_EMPTY_PATCH: wf-1/);
});

test('NODE_COUNT_OR_EMPTY_PATCH quando quantidade de nós no live difere da base sem onlyNodes', () => {
  const cenario = criarCenario();
  cenario.live.nodes.push({ id: 'n3', name: 'Extra', type: 'n8n-nodes-base.noOp', parameters: {} });
  assert.throws(() => prepararPatch(cenario), /NODE_COUNT_OR_EMPTY_PATCH: wf-1/);
});

test('NODE_COUNT_OR_EMPTY_PATCH quando quantidade de alterações difere de onlyNodes', () => {
  const cenario = criarCenario({ onlyNodes: ['Motor', 'Auxiliar'] });
  // Apenas Motor mudou, Auxiliar permaneceu igual.
  assert.throws(() => prepararPatch(cenario), /NODE_COUNT_OR_EMPTY_PATCH: wf-1/);
});

test('normalização de CRLF e espaços finais não gera LIVE_CODE_DRIFT nem alteração falsa', () => {
  const cenario = criarCenario();
  cenario.base.nodes[0].parameters.jsCode = 'const a = 1;\r\nreturn a;   ';
  cenario.live.nodes[0].parameters.jsCode = 'const a = 1;\nreturn a;';
  cenario.local.nodes[0].parameters.jsCode = 'const a = 2;\nreturn a;';

  const resultado = prepararPatch(cenario);
  assert.equal(resultado.changes.length, 1);
  assert.equal(resultado.changes[0].oldSha256, digest('const a = 1;\nreturn a;'));
});
