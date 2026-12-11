'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  planejarMarcas,
  criarClienteN8nLeitura,
  executarArranque,
} = require('../arranque_marcas.cjs');

test('planejarMarcas coloca workflow com jsCode idêntico em criar usando headCommit', () => {
  const plano = planejarMarcas({
    live: [
      {
        id: 'wf-core',
        nodes: [
          { id: 'n1', name: 'Motor', parameters: { jsCode: 'const x = 1;\nreturn x;' } },
          { id: 'n2', name: 'Webhook', parameters: { path: 'entrada' } },
        ],
      },
    ],
    builds: {
      'wf-core': {
        nodes: [
          { id: 'n1', name: 'Motor', parameters: { jsCode: 'const x = 1;\nreturn x;' } },
          { id: 'n2', name: 'Webhook', parameters: { path: 'entrada' } },
        ],
      },
    },
    headCommit: 'abc1234',
  });

  assert.deepEqual(plano, {
    criar: [{ workflowId: 'wf-core', commit: 'abc1234' }],
    divergentes: [],
  });
});

test('planejarMarcas envia workflow com jsCode diferente para divergentes sem criar marca', () => {
  const plano = planejarMarcas({
    live: [
      {
        id: 'wf-igual',
        nodes: [{ id: 'n1', name: 'A', parameters: { jsCode: 'return 1;' } }],
      },
      {
        id: 'wf-diff',
        nodes: [{ id: 'n1', name: 'B', parameters: { jsCode: 'return 2;' } }],
      },
    ],
    builds: {
      'wf-igual': {
        nodes: [{ id: 'n1', name: 'A', parameters: { jsCode: 'return 1;' } }],
      },
      'wf-diff': {
        nodes: [{ id: 'n1', name: 'B', parameters: { jsCode: 'return 99;' } }],
      },
    },
    headCommit: 'deadbeef',
  });

  assert.deepEqual(plano, {
    criar: [{ workflowId: 'wf-igual', commit: 'deadbeef' }],
    divergentes: ['wf-diff'],
  });
});

test('planejarMarcas normaliza CRLF, espaços finais no jsCode e ignora ordem dos nós', () => {
  const plano = planejarMarcas({
    live: [
      {
        id: 'wf-norm',
        nodes: [
          { id: 'n2', name: 'Segundo', parameters: { jsCode: 'const b = 2;\r\n   \r\n' } },
          { id: 'n1', name: 'Primeiro', parameters: { jsCode: 'const a = 1;\r\n' } },
        ],
      },
    ],
    builds: {
      'wf-norm': {
        nodes: [
          { id: 'n1', name: 'Primeiro', parameters: { jsCode: 'const a = 1;' } },
          { id: 'n2', name: 'Segundo', parameters: { jsCode: 'const b = 2;\n' } },
        ],
      },
    },
    headCommit: '1122334',
  });

  assert.deepEqual(plano, {
    criar: [{ workflowId: 'wf-norm', commit: '1122334' }],
    divergentes: [],
  });
});

test('planejarMarcas trata workflow sem build correspondente ou ausente no live como divergente', () => {
  const plano = planejarMarcas({
    live: [
      {
        id: 'wf-so-live',
        nodes: [{ id: 'n1', name: 'A', parameters: { jsCode: 'return 1;' } }],
      },
    ],
    builds: {
      'wf-so-build': {
        nodes: [{ id: 'n1', name: 'B', parameters: { jsCode: 'return 2;' } }],
      },
    },
    headCommit: '9988776',
  });

  assert.deepEqual(plano, {
    criar: [],
    divergentes: ['wf-so-live', 'wf-so-build'],
  });
});

test('planejarMarcas prioriza activeVersion.nodes quando presente no workflow live', () => {
  const plano = planejarMarcas({
    live: [
      {
        id: 'wf-rascunho',
        nodes: [{ id: 'n1', name: 'Core', parameters: { jsCode: 'return "rascunho";' } }],
        activeVersion: {
          nodes: [{ id: 'n1', name: 'Core', parameters: { jsCode: 'return "ativo";' } }],
        },
      },
    ],
    builds: {
      'wf-rascunho': {
        nodes: [{ id: 'n1', name: 'Core', parameters: { jsCode: 'return "ativo";' } }],
      },
    },
    headCommit: 'cafe123',
  });

  assert.deepEqual(plano, {
    criar: [{ workflowId: 'wf-rascunho', commit: 'cafe123' }],
    divergentes: [],
  });
});

test('planejarMarcas rejeita headCommit ausente ou vazio', () => {
  assert.throws(
    () => planejarMarcas({ live: [], builds: {}, headCommit: '   ' }),
    /headCommit/i,
  );
});

test('planejarMarcas envia para divergentes quando conexões diferem mesmo com jsCode igual', () => {
  const nos = [
    { id: 'n1', name: 'Webhook', type: 'n8n-nodes-base.webhook', parameters: {} },
    { id: 'n2', name: 'Motor', type: 'n8n-nodes-base.code', parameters: { jsCode: 'return 1;' } },
  ];

  const plano = planejarMarcas({
    live: [
      {
        id: 'wf-conn-diff',
        nodes: nos,
        connections: {
          Webhook: { main: [[{ node: 'Motor', type: 'main', index: 0 }]] },
        },
      },
      {
        id: 'wf-conn-active',
        nodes: nos,
        connections: {
          Webhook: { main: [[{ node: 'Motor', type: 'main', index: 0 }]] },
        },
        activeVersion: {
          nodes: nos,
          connections: {
            Webhook: { main: [[{ node: 'OutroNo', type: 'main', index: 0 }]] },
          },
        },
      },
    ],
    builds: {
      'wf-conn-diff': {
        nodes: nos,
        connections: {
          Webhook: { main: [[{ node: 'Motor', type: 'main', index: 1 }]] },
        },
      },
      'wf-conn-active': {
        nodes: nos,
        connections: {
          Webhook: { main: [[{ node: 'Motor', type: 'main', index: 0 }]] },
        },
      },
    },
    headCommit: 'c0ffee1',
  });

  assert.deepEqual(plano, {
    criar: [],
    divergentes: ['wf-conn-diff', 'wf-conn-active'],
  });
});

test('planejarMarcas envia para divergentes quando a lista de nós difere mesmo em nós sem jsCode', () => {
  const plano = planejarMarcas({
    live: [
      {
        id: 'wf-no-extra',
        nodes: [
          { id: 'n1', name: 'Motor', type: 'n8n-nodes-base.code', parameters: { jsCode: 'return 1;' } },
          { id: 'n2', name: 'Webhook', type: 'n8n-nodes-base.webhook', parameters: {} },
          { id: 'n3', name: 'SetExtra', type: 'n8n-nodes-base.set', parameters: {} },
        ],
        connections: {},
      },
    ],
    builds: {
      'wf-no-extra': {
        nodes: [
          { id: 'n1', name: 'Motor', type: 'n8n-nodes-base.code', parameters: { jsCode: 'return 1;' } },
          { id: 'n2', name: 'Webhook', type: 'n8n-nodes-base.webhook', parameters: {} },
        ],
        connections: {},
      },
    },
    headCommit: 'c0ffee2',
  });

  assert.deepEqual(plano, {
    criar: [],
    divergentes: ['wf-no-extra'],
  });
});

test('planejarMarcas envia para divergentes quando nome ou tipo de um nó difere', () => {
  const plano = planejarMarcas({
    live: [
      {
        id: 'wf-nome-diff',
        nodes: [
          { id: 'n1', name: 'MotorRenomeado', type: 'n8n-nodes-base.code', parameters: { jsCode: 'return 1;' } },
        ],
        connections: {},
      },
      {
        id: 'wf-tipo-diff',
        nodes: [
          { id: 'n1', name: 'Motor', type: 'n8n-nodes-base.function', parameters: { jsCode: 'return 1;' } },
        ],
        connections: {},
      },
    ],
    builds: {
      'wf-nome-diff': {
        nodes: [
          { id: 'n1', name: 'Motor', type: 'n8n-nodes-base.code', parameters: { jsCode: 'return 1;' } },
        ],
        connections: {},
      },
      'wf-tipo-diff': {
        nodes: [
          { id: 'n1', name: 'Motor', type: 'n8n-nodes-base.code', parameters: { jsCode: 'return 1;' } },
        ],
        connections: {},
      },
    },
    headCommit: 'c0ffee3',
  });

  assert.deepEqual(plano, {
    criar: [],
    divergentes: ['wf-nome-diff', 'wf-tipo-diff'],
  });
});

test('planejarMarcas cria marca quando nós, nomes, tipos, conexões e jsCode batem independente da ordem', () => {
  const plano = planejarMarcas({
    live: [
      {
        id: 'wf-ok',
        nodes: [
          { id: 'n2', name: 'Motor', type: 'n8n-nodes-base.code', parameters: { jsCode: 'return 1;\r\n' } },
          { id: 'n1', name: 'Webhook', type: 'n8n-nodes-base.webhook', parameters: { path: 'x' } },
        ],
        connections: {
          Motor: { main: [] },
          Webhook: { main: [[{ index: 0, node: 'Motor', type: 'main' }]] },
        },
      },
    ],
    builds: {
      'wf-ok': {
        nodes: [
          { id: 'n1', name: 'Webhook', type: 'n8n-nodes-base.webhook', parameters: { path: 'y' } },
          { id: 'n2', name: 'Motor', type: 'n8n-nodes-base.code', parameters: { jsCode: 'return 1;' } },
        ],
        connections: {
          Webhook: { main: [[{ node: 'Motor', type: 'main', index: 0 }]] },
          Motor: { main: [] },
        },
      },
    },
    headCommit: 'c0ffee4',
  });

  assert.deepEqual(plano, {
    criar: [{ workflowId: 'wf-ok', commit: 'c0ffee4' }],
    divergentes: [],
  });
});

test('criarClienteN8nLeitura usa apenas GET com X-N8N-API-KEY, devolve null em 404 e oculta segredo em erro', async () => {
  const chamadas = [];
  const segredo = 'n8n_segredo_super_confidencial';

  const cliente = criarClienteN8nLeitura({
    baseUrl: 'https://n8n.exemplo.local/',
    chave: segredo,
    fetchImpl: async (url, init) => {
      chamadas.push({ url, method: init.method, headers: init.headers });
      if (url.endsWith('/wf-ok')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'wf-ok', nodes: [] }),
        };
      }
      if (url.endsWith('/wf-404')) {
        return { ok: false, status: 404, text: async () => 'not found' };
      }
      return {
        ok: false,
        status: 500,
        text: async () => `erro interno com ${segredo}`,
      };
    },
  });

  const ok = await cliente.obterWorkflow('wf-ok');
  assert.deepEqual(ok, { id: 'wf-ok', nodes: [] });

  const ausente = await cliente.obterWorkflow('wf-404');
  assert.equal(ausente, null);

  await assert.rejects(
    () => cliente.obterWorkflow('wf-erro'),
    (erro) => {
      assert.match(erro.message, /HTTP 500/);
      assert.equal(erro.message.includes(segredo), false);
      return true;
    },
  );

  assert.equal(chamadas.length, 3);
  for (const chamada of chamadas) {
    assert.equal(chamada.method, 'GET');
    assert.equal(chamada.headers['X-N8N-API-KEY'], segredo);
  }
});

test('executarArranque sem aplicar gera build em NORIA_BUILD_OUT_DIR temporário, imprime plano e não cria tags nem faz push', async () => {
  const metodosHttp = [];
  const comandosGit = [];
  const saidas = [];
  let dirBuildUsado = null;
  let marcasGravadas = 0;

  const resultado = await executarArranque({
    env: {
      N8N_BASE_URL: 'https://n8n.exemplo.local',
      N8N_API_KEY: 'chave-teste-123',
    },
    aplicar: false,
    repoDir: os.tmpdir(),
    git: (args) => {
      comandosGit.push(args);
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') return 'a1b2c3d4\n';
      throw new Error(`Comando git inesperado: ${args.join(' ')}`);
    },
    rodar: async (_comando, _args, opcoes) => {
      dirBuildUsado = opcoes.env.NORIA_BUILD_OUT_DIR;
      assert.ok(dirBuildUsado && dirBuildUsado.length > 0);
      const pastaWf = path.join(dirBuildUsado, 'n8n', 'workflows');
      fs.mkdirSync(pastaWf, { recursive: true });
      fs.writeFileSync(
        path.join(pastaWf, 'NORIA-CORE--wf1.json'),
        JSON.stringify({ id: 'wf1', nodes: [{ id: 'n1', parameters: { jsCode: 'return 1;' } }] }),
      );
      fs.writeFileSync(
        path.join(pastaWf, 'NORIA-EXT--wf2.json'),
        JSON.stringify({ id: 'wf2', nodes: [{ id: 'n1', parameters: { jsCode: 'return 2;' } }] }),
      );
      return '';
    },
    fetchImpl: async (url, init) => {
      metodosHttp.push(init.method);
      if (url.endsWith('/wf1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'wf1', nodes: [{ id: 'n1', parameters: { jsCode: 'return 1;' } }] }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ id: 'wf2', nodes: [{ id: 'n1', parameters: { jsCode: 'return 999;' } }] }),
      };
    },
    gravarMarcaFn: () => {
      marcasGravadas += 1;
    },
    saida: (texto) => saidas.push(texto),
  });

  assert.deepEqual(resultado, {
    criar: [{ workflowId: 'wf1', commit: 'a1b2c3d4' }],
    divergentes: ['wf2'],
    aplicado: false,
  });
  assert.deepEqual(metodosHttp, ['GET', 'GET']);
  assert.equal(marcasGravadas, 0);
  assert.equal(comandosGit.some((args) => args[0] === 'push' || args[0] === 'tag'), false);
  assert.equal(fs.existsSync(dirBuildUsado), false);
  assert.equal(saidas.length, 1);
  assert.match(saidas[0], /wf1/);
  assert.match(saidas[0], /wf2/);
});

test('executarArranque com aplicar cria tags localmente via gravarMarca apenas para idênticos e nunca faz push', async () => {
  const comandosGit = [];
  const marcasCriadas = [];
  const saidas = [];

  const resultado = await executarArranque({
    env: {
      N8N_BASE_URL: 'https://n8n.exemplo.local',
      N8N_API_KEY: 'chave-teste-456',
    },
    aplicar: true,
    repoDir: os.tmpdir(),
    git: (args) => {
      comandosGit.push(args);
      if (args[0] === 'rev-parse' && args[1] === 'HEAD') return 'f00ba4\n';
      if (args[0] === 'tag') return '';
      throw new Error(`Comando git inesperado: ${args.join(' ')}`);
    },
    rodar: async (_comando, _args, opcoes) => {
      const pastaWf = path.join(opcoes.env.NORIA_BUILD_OUT_DIR, 'n8n', 'workflows');
      fs.mkdirSync(pastaWf, { recursive: true });
      fs.writeFileSync(
        path.join(pastaWf, 'NORIA-CORE--wf1.json'),
        JSON.stringify({ id: 'wf1', nodes: [{ id: 'n1', parameters: { jsCode: 'return 1;' } }] }),
      );
      fs.writeFileSync(
        path.join(pastaWf, 'NORIA-EXT--wf2.json'),
        JSON.stringify({ id: 'wf2', nodes: [{ id: 'n1', parameters: { jsCode: 'return 2;' } }] }),
      );
      return '';
    },
    fetchImpl: async (url) => {
      if (url.endsWith('/wf1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'wf1', nodes: [{ id: 'n1', parameters: { jsCode: 'return 1;' } }] }),
        };
      }
      return { ok: false, status: 404, text: async () => 'not found' };
    },
    gravarMarcaFn: (gitFn, workflowId, commit) => {
      marcasCriadas.push({ workflowId, commit });
      gitFn(['tag', '-f', `no-ar/${workflowId}`, commit]);
    },
    saida: (texto) => saidas.push(texto),
  });

  assert.deepEqual(resultado, {
    criar: [{ workflowId: 'wf1', commit: 'f00ba4' }],
    divergentes: ['wf2'],
    aplicado: true,
  });
  assert.deepEqual(marcasCriadas, [{ workflowId: 'wf1', commit: 'f00ba4' }]);
  assert.equal(comandosGit.some((args) => args[0] === 'push'), false);
  assert.equal(
    comandosGit.some((args) => args[0] === 'tag' && args[2] === 'no-ar/wf1' && args[3] === 'f00ba4'),
    true,
  );
  assert.match(saidas[0], /git push/i);
});
