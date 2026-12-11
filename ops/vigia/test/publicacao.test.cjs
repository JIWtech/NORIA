'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  extrairIdWorkflowDoArquivo,
  calcularWorkflowsAlterados,
  verificarEscopoWorkflows,
  formatarLinhaRegistroPublicacao,
  criarClienteN8nPublicacao,
  publicarCorrecao,
} = require('../lib/publicacao.cjs');

function criarWorkflow(id, codigo, opcoes = {}) {
  return {
    id,
    name: `Workflow ${id}`,
    active: opcoes.active ?? true,
    versionId: opcoes.versionId ?? 'v1',
    activeVersionId: opcoes.activeVersionId ?? opcoes.versionId ?? 'v1',
    nodes: [
      {
        id: `no-${id}`,
        name: 'Motor',
        type: 'n8n-nodes-base.code',
        parameters: { jsCode: codigo, mode: 'runOnceForAllItems' },
      },
    ],
    connections: {},
    settings: { executionOrder: 'v1' },
  };
}

// Monta um conjunto completo de dublês em memória para testar publicarCorrecao.
function criarAmbientePublicacao(overrides = {}) {
  const eventos = [];
  const baseWf = criarWorkflow('wf-core', 'return [{ json: { v: 1 } }];');
  const localWf = criarWorkflow('wf-core', 'return [{ json: { v: 2 } }];');
  let liveAtual = criarWorkflow('wf-core', 'return [{ json: { v: 1 } }];', { versionId: 'v10' });

  const correcao = overrides.correcao ?? {
    codigo: 'F7K2',
    tenant: 'nb_bronze',
    branch: 'vigia/20261211-1405-1',
    base: 'abc1234',
    workflows: ['wf-core'],
  };

  const n8n = overrides.n8n ?? {
    async obterWorkflow(id) {
      eventos.push(`n8n:get:${id}`);
      if (id !== liveAtual.id) throw new Error(`workflow desconhecido: ${id}`);
      return structuredClone(liveAtual);
    },
    async atualizarWorkflow(id, body) {
      eventos.push(`n8n:put:${id}`);
      const versaoNova = overrides.versaoPosPut ?? 'v11';
      const ativaPosPut = overrides.ativaAposPut ?? versaoNova;
      liveAtual = {
        ...structuredClone(liveAtual),
        name: body.name,
        nodes: structuredClone(body.nodes),
        connections: structuredClone(body.connections),
        settings: structuredClone(body.settings),
        versionId: versaoNova,
        activeVersionId: ativaPosPut,
        active: true,
      };
      return structuredClone(liveAtual);
    },
    async ativarWorkflow(id) {
      eventos.push(`n8n:activate:${id}`);
      liveAtual.activeVersionId = liveAtual.versionId;
      liveAtual.active = true;
      return structuredClone(liveAtual);
    },
  };

  const comandosGit = [];
  const rodar = overrides.rodar ?? (async (comando, args) => {
    const assinatura = `${comando} ${args.join(' ')}`;
    comandosGit.push(assinatura);
    if (comando === 'git' && args[0] === 'checkout') eventos.push(`git:checkout:${args[1]}`);
    else if (comando === 'git' && args[0] === 'merge' && args[1] === '--abort') eventos.push('git:merge:abort');
    else if (comando === 'git' && args[0] === 'merge') eventos.push('git:merge');
    else if (comando === 'git' && args[0] === 'push') eventos.push(`git:push:${args.slice(2).join(',')}`);
    else eventos.push(`cmd:${assinatura}`);
    return '';
  });

  const marcasGravadas = [];
  const gravarMarca = overrides.gravarMarca ?? ((gitFn, workflowId, commit) => {
    eventos.push(`marca:${workflowId}:${commit}`);
    marcasGravadas.push({ workflowId, commit });
  });

  const gerarBuilds = overrides.gerarBuilds ?? (async () => {
    eventos.push('build');
    return {
      base: overrides.buildsBase ?? { 'wf-core': structuredClone(baseWf) },
      local: overrides.buildsLocal ?? { 'wf-core': structuredClone(localWf) },
      commitBranch: overrides.commitBranch ?? 'deadbeef',
      worktreeBranch: '/tmp/wt-branch',
      limpar: async () => {
        eventos.push('limpar');
      },
    };
  });

  const validarRelease = overrides.validarRelease ?? (async () => {
    eventos.push('validacao');
  });

  const salvarBackup = overrides.salvarBackup ?? (async () => {
    eventos.push('backup');
    return '/repo/.local/deploy_backups/2026-12-11T18-00-00-000Z-F7K2';
  });

  const linhasRegistradas = [];
  const registrarPublicacao = overrides.registrarPublicacao ?? (async ({ linha }) => {
    eventos.push('registro');
    linhasRegistradas.push(linha);
  });

  const deps = {
    n8n,
    rodar,
    gravarMarca,
    gerarBuilds,
    validarRelease,
    salvarBackup,
    registrarPublicacao,
    aprovador: '5511999999999',
    agora: () => new Date('2026-12-11T18:00:00.000Z'),
    repoDir: '/repo',
    ...overrides.depsExtras,
  };

  return { correcao, deps, eventos, comandosGit, marcasGravadas, linhasRegistradas, obterLive: () => liveAtual };
}

test('extrairIdWorkflowDoArquivo extrai o id do padrão nome--id.json', () => {
  assert.equal(extrairIdWorkflowDoArquivo('noria_core--AbCd1234.json'), 'AbCd1234');
  assert.equal(extrairIdWorkflowDoArquivo('n8n/workflows/nb_bronze--wf_99.json'), 'wf_99');
  assert.equal(extrairIdWorkflowDoArquivo('sem_separador.json'), null);
  assert.equal(extrairIdWorkflowDoArquivo('notas.md'), null);
});

test('calcularWorkflowsAlterados identifica apenas workflows cujo conteúdo mudou', () => {
  const base = {
    'wf-1': criarWorkflow('wf-1', 'return 1;'),
    'wf-2': criarWorkflow('wf-2', 'return 2;\r\n'),
  };
  const local = {
    'wf-1': criarWorkflow('wf-1', 'return 10;'),
    'wf-2': criarWorkflow('wf-2', 'return 2;\n'),
  };
  assert.deepEqual(calcularWorkflowsAlterados(base, local), ['wf-1']);
});

test('verificarEscopoWorkflows recusa workflow extra e diff vazio', () => {
  assert.deepEqual(
    verificarEscopoWorkflows({ alterados: ['wf-1', 'wf-extra'], permitidos: ['wf-1'] }),
    { ok: false, motivo: 'workflows_fora_do_escopo', extras: ['wf-extra'], ausentes: [] }
  );
  assert.deepEqual(
    verificarEscopoWorkflows({ alterados: [], permitidos: ['wf-1'] }),
    { ok: false, motivo: 'diff_vazio', extras: [], ausentes: ['wf-1'] }
  );
  assert.deepEqual(
    verificarEscopoWorkflows({ alterados: ['wf-1'], permitidos: ['wf-1'] }),
    { ok: true, extras: [], ausentes: [] }
  );
});

test('formatarLinhaRegistroPublicacao gera linha Markdown segura com todos os campos', () => {
  const linha = formatarLinhaRegistroPublicacao({
    dataUtc: '2026-12-11T18:00:00.000Z',
    codigo: 'F7K2',
    tenant: 'nb_bronze',
    workflows: ['wf-core'],
    antes: 'wf-core:v10',
    depois: 'wf-core:v11',
    aprovador: '5511999999999',
    rollback: 'reativar v10 | backup',
  });
  assert.match(linha, /^\| 2026-12-11T18:00:00\.000Z \| F7K2 \| nb_bronze \| wf-core \| wf-core:v10 \| wf-core:v11 \| 5511999999999 \| reativar v10 \\\| backup \|$/);
});

test('publicarCorrecao executa todas as etapas na ordem correta e retorna publicado e integrado', async () => {
  const { correcao, deps, eventos, marcasGravadas, linhasRegistradas } = criarAmbientePublicacao();

  const resultado = await publicarCorrecao(correcao, deps);

  assert.equal(resultado.ok, true);
  assert.equal(resultado.publicado, true);
  assert.equal(resultado.integrado, true);
  assert.equal(resultado.antes, 'wf-core:v10');
  assert.equal(resultado.depois, 'wf-core:v11');
  assert.match(resultado.rollback, /wf-core:v10/);
  assert.deepEqual(marcasGravadas, [{ workflowId: 'wf-core', commit: 'deadbeef' }]);
  assert.equal(linhasRegistradas.length, 1);
  assert.match(linhasRegistradas[0], /F7K2/);

  // Ordem esperada: build -> check (get) -> validacao -> backup -> apply (get/put/get) -> check_pos_apply (get) -> marca -> registro -> merge -> push -> limpar
  assert.deepEqual(eventos, [
    'build',
    'n8n:get:wf-core',
    'validacao',
    'backup',
    'n8n:get:wf-core',
    'n8n:put:wf-core',
    'n8n:get:wf-core',
    'n8n:get:wf-core',
    'marca:wf-core:deadbeef',
    'registro',
    'git:checkout:dev',
    'git:merge',
    'git:push:dev',
    'git:push:--force,refs/tags/no-ar/wf-core',
    'limpar',
  ]);
});

test('publicarCorrecao recusa antes do backup quando diff tem workflow extra fora de correcao.workflows', async () => {
  const { correcao, deps, eventos } = criarAmbientePublicacao({
    buildsBase: {
      'wf-core': criarWorkflow('wf-core', 'return 1;'),
      'wf-outro': criarWorkflow('wf-outro', 'return 1;'),
    },
    buildsLocal: {
      'wf-core': criarWorkflow('wf-core', 'return 2;'),
      'wf-outro': criarWorkflow('wf-outro', 'return 999;'),
    },
  });

  const resultado = await publicarCorrecao(correcao, deps);

  assert.equal(resultado.ok, false);
  assert.equal(resultado.publicado, false);
  assert.equal(resultado.integrado, false);
  assert.equal(resultado.etapa, 'check');
  assert.match(resultado.detalhe, /wf-outro/);
  assert.equal(eventos.includes('backup'), false);
  assert.equal(eventos.includes('n8n:put:wf-core'), false);
  assert.equal(eventos.some((e) => e.startsWith('marca:')), false);
});

test('publicarCorrecao recusa antes do backup quando prepararPatch detecta LIVE_CODE_DRIFT', async () => {
  const { correcao, deps, eventos } = criarAmbientePublicacao({
    buildsBase: { 'wf-core': criarWorkflow('wf-core', 'return [{ json: { v: 999 } }];') },
  });

  const resultado = await publicarCorrecao(correcao, deps);

  assert.equal(resultado.ok, false);
  assert.equal(resultado.publicado, false);
  assert.equal(resultado.etapa, 'check');
  assert.match(resultado.detalhe, /LIVE_CODE_DRIFT/);
  assert.equal(eventos.includes('backup'), false);
  assert.equal(eventos.includes('n8n:put:wf-core'), false);
});

test('publicarCorrecao recusa antes do backup quando validate_noria_release falha', async () => {
  const { correcao, deps, eventos } = criarAmbientePublicacao({
    validarRelease: async () => {
      eventos.push('validacao');
      throw new Error('regressao falhou');
    },
  });

  const resultado = await publicarCorrecao(correcao, deps);

  assert.equal(resultado.ok, false);
  assert.equal(resultado.publicado, false);
  assert.equal(resultado.etapa, 'validacao');
  assert.equal(eventos.includes('backup'), false);
  assert.equal(eventos.includes('n8n:put:wf-core'), false);
});

test('publicarCorrecao com falha no apply não grava marca e retorna publicado false', async () => {
  const baseEnv = criarAmbientePublicacao();
  const n8nComFalha = {
    ...baseEnv.deps.n8n,
    async atualizarWorkflow(id) {
      baseEnv.eventos.push(`n8n:put:${id}`);
      throw new Error('HTTP 500 no n8n');
    },
  };

  const resultado = await publicarCorrecao(baseEnv.correcao, {
    ...baseEnv.deps,
    n8n: n8nComFalha,
  });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.publicado, false);
  assert.equal(resultado.integrado, false);
  assert.equal(resultado.etapa, 'apply');
  assert.equal(baseEnv.marcasGravadas.length, 0);
  assert.equal(baseEnv.eventos.includes('registro'), false);
  assert.equal(baseEnv.eventos.includes('git:merge'), false);
});

test('publicarCorrecao ativa workflow no n8n quando activeVersionId difere após PUT', async () => {
  const { correcao, deps, eventos } = criarAmbientePublicacao({
    versaoPosPut: 'v11',
    ativaAposPut: 'v10',
  });

  const resultado = await publicarCorrecao(correcao, deps);

  assert.equal(resultado.ok, true);
  assert.equal(resultado.publicado, true);
  assert.equal(eventos.includes('n8n:activate:wf-core'), true);
});

test('publicarCorrecao com conflito no dev retorna publicado true, integrado false e etapa conflito_dev', async () => {
  const eventos = [];
  const { correcao, deps, marcasGravadas } = criarAmbientePublicacao({
    rodar: async (comando, args) => {
      if (comando === 'git' && args[0] === 'merge' && args[1] === '--no-ff') {
        eventos.push('git:merge:falhou');
        throw new Error('CONFLICT (content): Merge conflict in n8n/sources/noria_core.js');
      }
      if (comando === 'git' && args[0] === 'merge' && args[1] === '--abort') {
        eventos.push('git:merge:abort');
        return '';
      }
      if (comando === 'git' && args[0] === 'push') {
        eventos.push('git:push');
      }
      return '';
    },
  });

  const resultado = await publicarCorrecao(correcao, deps);

  assert.equal(resultado.ok, false);
  assert.equal(resultado.publicado, true);
  assert.equal(resultado.integrado, false);
  assert.equal(resultado.etapa, 'conflito_dev');
  assert.equal(resultado.antes, 'wf-core:v10');
  assert.equal(resultado.depois, 'wf-core:v11');
  assert.equal(marcasGravadas.length, 1);
  assert.equal(eventos.includes('git:merge:abort'), true);
  assert.equal(eventos.includes('git:push'), false);
});

test('publicarCorrecao com falha no push retorna publicado true, integrado false e etapa push', async () => {
  const { correcao, deps, marcasGravadas } = criarAmbientePublicacao({
    rodar: async (comando, args) => {
      if (comando === 'git' && args[0] === 'push') {
        throw new Error('fatal: remote rejected');
      }
      return '';
    },
  });

  const resultado = await publicarCorrecao(correcao, deps);

  assert.equal(resultado.ok, false);
  assert.equal(resultado.publicado, true);
  assert.equal(resultado.integrado, false);
  assert.equal(resultado.etapa, 'push');
  assert.equal(marcasGravadas.length, 1);
});

test('criarClienteN8nPublicacao envia X-N8N-API-KEY e nunca expõe a chave em erros', async () => {
  const segredo = 'n8n_segredo_super_confidencial_123';
  const chamadas = [];
  const cliente = criarClienteN8nPublicacao({
    baseUrl: 'https://n8n.exemplo.com/',
    chave: segredo,
    fetchImpl: async (url, opcoes) => {
      chamadas.push({ url, opcoes });
      return {
        ok: false,
        status: 502,
        text: async () => `erro interno com chave ${segredo}`,
      };
    },
  });

  await assert.rejects(
    () => cliente.obterWorkflow('wf-1'),
    (erro) => {
      assert.equal(erro.message.includes(segredo), false);
      assert.match(erro.message, /HTTP 502/);
      return true;
    }
  );
  assert.equal(chamadas[0].url, 'https://n8n.exemplo.com/api/v1/workflows/wf-1');
  assert.equal(chamadas[0].opcoes.headers['X-N8N-API-KEY'], segredo);
});

test('publicarCorrecao lê credenciais n8n de env injetado sem acessar .env e falha claramente se faltarem', async () => {
  const { correcao, deps } = criarAmbientePublicacao();
  delete deps.n8n;

  const resultado = await publicarCorrecao(correcao, {
    ...deps,
    env: {},
  });

  assert.equal(resultado.ok, false);
  assert.equal(resultado.publicado, false);
  assert.equal(resultado.etapa, 'configuracao');
  assert.match(resultado.detalhe, /N8N_BASE_URL|N8N_API_KEY/);
});
