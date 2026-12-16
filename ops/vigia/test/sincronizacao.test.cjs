'use strict';
// Sincronização do que está no ar: git de verdade (origin + clone) e n8n falso.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { sincronizarNoAr, workflowDoTenant, WORKFLOW_MOTOR_CORE } = require('../lib/sincronizacao.cjs');
const { rodarPadrao } = require('../lib/publicacao.cjs');
const { executarChecagem } = require('../lib/checagem.cjs');
const estadoReal = require('../lib/estado.cjs');
const relatorioReal = require('../lib/relatorio.cjs');
const { listarMarcas } = require('../lib/marcas.cjs');

const ARQ_A = 'NORIA-CORE-A--wfA.json';
const ARQ_B = 'NORIA-EXT-B--wfB.json';
const ENV_GIT = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Vigia Teste',
  GIT_AUTHOR_EMAIL: 'vigia@example.invalid',
  GIT_COMMITTER_NAME: 'Vigia Teste',
  GIT_COMMITTER_EMAIL: 'vigia@example.invalid',
};

// Gerador mínimo: põe fontes/<x>.js no nó do molde, como o build real faz.
const BUILD = `
const fs = require('node:fs'); const path = require('node:path');
const raiz = path.resolve(__dirname, '..'); const saida = process.env.NORIA_BUILD_OUT_DIR;
for (const [arquivo, fonte] of [['${ARQ_A}', 'a.js'], ['${ARQ_B}', 'b.js']]) {
  const wf = JSON.parse(fs.readFileSync(path.join(raiz, 'n8n/workflows', arquivo), 'utf8'));
  wf.nodes[0].parameters.jsCode = fs.readFileSync(path.join(raiz, 'n8n/sources', fonte), 'utf8');
  fs.mkdirSync(path.join(saida, 'n8n/workflows'), { recursive: true });
  fs.writeFileSync(path.join(saida, 'n8n/workflows', arquivo), JSON.stringify(wf));
}
if (process.env.N8N_API_KEY) throw new Error('segredo no build');
`;

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, env: ENV_GIT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function montar(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-sinc-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const origem = path.join(raiz, 'origin.git');
  const pc = path.join(raiz, 'pc');
  const repoDir = path.join(raiz, 'clone');
  git(raiz, 'init', '--bare', '-b', 'dev', origem);
  git(raiz, 'clone', origem, pc);
  fs.mkdirSync(path.join(pc, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(pc, 'n8n/sources'), { recursive: true });
  fs.writeFileSync(path.join(pc, 'scripts/build_noria_workflows.cjs'), BUILD);
  fs.writeFileSync(path.join(pc, '.gitignore'), 'n8n/workflows/*.json\n');

  const enviar = (fontes) => {
    for (const [nome, codigo] of Object.entries(fontes)) fs.writeFileSync(path.join(pc, 'n8n/sources', nome), codigo);
    git(pc, 'add', '.');
    git(pc, 'commit', '-m', 'mudança');
    git(pc, 'push', 'origin', 'HEAD:refs/heads/dev');
    return git(pc, 'rev-parse', 'HEAD');
  };
  const primeiro = enviar({ 'a.js': 'return "a1";', 'b.js': 'return "b1";' });
  git(raiz, 'clone', origem, repoDir);

  const noAr = { wfA: 'return "a1";', wfB: 'return "b1";' };
  const montarLive = (id) => ({
    id,
    name: `Nome ${id}`,
    nodes: [{ id: 'n1', name: 'Código', type: 'code', parameters: { jsCode: 'rascunho' } }],
    connections: {},
    activeVersion: {
      nodes: [{ id: 'n1', name: 'Código', type: 'code', parameters: { jsCode: noAr[id] } }],
      connections: {},
    },
  });
  const n8n = { obterWorkflow: async (id) => (noAr[id] ? montarLive(id) : null) };

  const contagem = { builds: 0 };
  const logs = [];
  const rodar = (comando, args, opcoes = {}) => {
    if (comando === process.execPath) contagem.builds += 1;
    return rodarPadrao(comando, args, { env: ENV_GIT, ...opcoes });
  };
  const gitSync = (args) => execFileSync('git', args, { cwd: repoDir, env: ENV_GIT, encoding: 'utf8' });
  const sincronizar = (extra = {}) => sincronizarNoAr({
    repoDir,
    worktreesDir: path.join(raiz, 'wts'),
    env: { ...ENV_GIT, N8N_API_KEY: 'segredo-de-teste' },
    n8n,
    rodar,
    aoLog: (m) => logs.push(m),
    ...extra,
  });
  return { repoDir, enviar, noAr, n8n, sincronizar, contagem, logs, primeiro, marcas: () => listarMarcas(gitSync) };
}

test('marca os workflows iguais ao dev, atualiza o clone e grava os moldes da versão ativa', async (t) => {
  const c = montar(t);
  const novo = c.enviar({ 'a.js': 'return "a2";' });
  c.noAr.wfA = 'return "a2";';
  const r = await c.sincronizar();

  assert.deepEqual(r.divergentes, []);
  assert.deepEqual(c.marcas(), { 'no-ar/wfA': novo, 'no-ar/wfB': novo });
  assert.equal(git(c.repoDir, 'rev-parse', 'HEAD'), novo);
  const molde = JSON.parse(fs.readFileSync(path.join(c.repoDir, 'n8n/workflows', ARQ_A), 'utf8'));
  assert.equal(molde.nodes[0].parameters.jsCode, 'return "a2";');
  assert.equal(git(c.repoDir, 'worktree', 'list').split('\n').length, 1);
});

test('dev à frente do que está no ar: a marca fica no commit antigo que bate', async (t) => {
  const c = montar(t);
  const novo = c.enviar({ 'a.js': 'return "a2 ainda não publicada";' });
  const r = await c.sincronizar();

  assert.deepEqual(r.divergentes, []);
  assert.deepEqual(c.marcas(), { 'no-ar/wfA': c.primeiro, 'no-ar/wfB': novo });
});

test('código no ar que não está no dev perde a marca e volta quando o dev recebe o código', async (t) => {
  const c = montar(t);
  await c.sincronizar();
  c.noAr.wfA = 'return "editado no n8n";';
  const r = await c.sincronizar();

  assert.deepEqual(r.divergentes, [{ workflowId: 'wfA', nome: 'Nome wfA' }]);
  assert.deepEqual(Object.keys(c.marcas()), ['no-ar/wfB']);

  const novo = c.enviar({ 'a.js': 'return "editado no n8n";' });
  assert.deepEqual((await c.sincronizar()).divergentes, []);
  assert.equal(c.marcas()['no-ar/wfA'], novo);
});

test('nada mudou desde a última rodada: não gera de novo', async (t) => {
  const c = montar(t);
  c.noAr.wfA = 'return "fora";';
  const primeira = await c.sincronizar();
  const antes = c.contagem.builds;
  const segunda = await c.sincronizar({ anterior: primeira });

  assert.equal(c.contagem.builds, antes);
  assert.deepEqual(segunda, primeira);
});

test('falha na leitura do n8n interrompe sem mexer nas marcas nem nos moldes', async (t) => {
  const c = montar(t);
  await c.sincronizar();
  const marcas = c.marcas();
  c.n8n.obterWorkflow = async (id) => {
    if (id === 'wfB') throw new Error('HTTP 503');
    return { id, name: id, nodes: [], connections: {} };
  };
  await assert.rejects(() => c.sincronizar(), /503/);
  assert.deepEqual(c.marcas(), marcas);
  const molde = JSON.parse(fs.readFileSync(path.join(c.repoDir, 'n8n/workflows', ARQ_A), 'utf8'));
  assert.equal(molde.nodes.length, 1);
});

test('dev com o gerador quebrado mantém a marca antiga que ainda bate', async (t) => {
  const c = montar(t);
  await c.sincronizar();
  fs.writeFileSync(path.join(path.dirname(c.repoDir), 'pc/scripts/build_noria_workflows.cjs'), `// ${ARQ_A} ${ARQ_B}\nthrow new Error("quebrou");`);
  c.enviar({});
  const r = await c.sincronizar();
  assert.deepEqual(r.divergentes, []);
  assert.equal(c.marcas()['no-ar/wfA'], c.primeiro);
  // Uma linha por commit, com a causa e sem a pilha inteira.
  const aviso = c.logs.find((linha) => linha.includes('não foram gerados'));
  assert.match(aviso, /Error: quebrou$/);
  assert.equal(aviso.includes('\n'), false);
});

test('workflowDoTenant: motor próprio quando existe, senão o CORE', () => {
  const raiz = path.resolve(__dirname, '../../..');
  assert.equal(workflowDoTenant(raiz, 'ic_salon'), 'yxdKP0PeskDMUFSo');
  assert.equal(workflowDoTenant(raiz, 'clinica_nubia_oficial'), WORKFLOW_MOTOR_CORE);
  assert.equal(workflowDoTenant(raiz, 'constructor'), WORKFLOW_MOTOR_CORE);
});

// --- checagem com sincronização ---

function montarChecagem(t, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-sinc-chk-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mensagens = [];
  const bases = [];
  const relogio = { agora: new Date('2026-12-16T12:00:00.000Z') };
  const marcas = overrides.marcas || {};
  const deps = {
    estadoArquivo: path.join(dir, 'estado.json'),
    travaArquivo: path.join(dir, 'vigia.lock'),
    whatsapp: { enviarTexto: async (_g, texto) => { mensagens.push(texto); } },
    grupoJid: '120363000000@g.us',
    agora: () => relogio.agora,
    aoLog: () => {},
    estado: estadoReal,
    relatorio: relatorioReal,
    montarFicha: null,
    coleta: {
      coletarErros: async () => ({ ocorrencias: overrides.grupos || [], truncado: false, ateQuando: null }),
      agruparPorAssinatura: (x) => x,
    },
    marcas: { lerMarca: () => null, listarMarcas: () => marcas },
    atualizarCopiaSimulador: async () => {},
    prepararWorktree: async ({ base, branch }) => { bases.push(base); return { worktree: path.join(dir, 'wt'), branch, base }; },
    prepararPacote: async () => path.join(dir, 'p.json'),
    investigador: async () => ({ ok: false, motivo: 'falha', detalhe: 'parou aqui' }),
    calcularWorkflowsAfetados: async () => [],
    resolverCommit: async () => 'abc',
    workflowDoTenant: (slug) => (slug === 'salon' ? 'wfSalon' : 'wfCore'),
    ...overrides.deps,
  };
  return { deps, mensagens, bases, relogio };
}

const grupo = (tenant, n) => ({
  tenant, assinatura: `${tenant}:erro_${n}`, ocorrencias: 1, exemplos: [], ultimo: new Date('2026-12-16T11:59:00.000Z'),
});

test('checagem avisa a divergência uma vez, e de novo só se aparecer outra', async (t) => {
  let divergentes = [{ workflowId: 'wfA', nome: 'Motor A' }];
  const recebidos = [];
  const c = montarChecagem(t, { deps: { sincronizar: async (anterior) => { recebidos.push(anterior); return { chave: 'k', divergentes }; } } });
  await executarChecagem(c.deps);
  await executarChecagem(c.deps);
  assert.equal(c.mensagens.length, 1);
  assert.match(c.mensagens[0], /Motor A/);
  assert.match(c.mensagens[0], /dev/);
  assert.equal(recebidos[1].chave, 'k');

  divergentes = [];
  await executarChecagem(c.deps);
  divergentes = [{ workflowId: 'wfA', nome: 'Motor A' }];
  await executarChecagem(c.deps);
  assert.equal(c.mensagens.length, 2);
});

test('tenant usa a marca do próprio motor; sem marca não gasta vaga e avisa uma vez por dia', async (t) => {
  const c = montarChecagem(t, {
    marcas: { 'no-ar/wfCore': 'commitCore', 'no-ar/wfOutro': 'commitOutro' },
    grupos: [grupo('salon', 1), grupo('salon', 2), grupo('nubia', 1), grupo('nubia', 2)],
    deps: { sincronizar: async () => ({ chave: 'k', divergentes: [] }) },
  });
  await executarChecagem(c.deps);
  assert.deepEqual(c.bases, ['commitCore', 'commitCore']);
  assert.equal(c.mensagens.filter((m) => /wfSalon/.test(m)).length, 1);

  c.relogio.agora = new Date('2026-12-16T12:45:00.000Z');
  await executarChecagem(c.deps);
  assert.equal(c.mensagens.filter((m) => /wfSalon/.test(m)).length, 1);
});

test('sincronização com falha: não investiga, avisa uma vez por dia e guarda os casos', async (t) => {
  const c = montarChecagem(t, {
    marcas: { 'no-ar/wfCore': 'commitCore' },
    grupos: [grupo('nubia', 1)],
    deps: { segredos: ['chave-secreta'], sincronizar: async () => { throw new Error('fetch falhou chave-secreta'); } },
  });
  await executarChecagem(c.deps);
  await executarChecagem(c.deps);
  assert.deepEqual(c.bases, []);
  assert.equal(c.mensagens.length, 1);
  assert.doesNotMatch(c.mensagens[0], /chave-secreta/);
  assert.equal(estadoReal.listarAssinaturasPendentes(estadoReal.carregarEstado(c.deps.estadoArquivo)).length, 1);
});
