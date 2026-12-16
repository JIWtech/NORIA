'use strict';
// Descobre, a cada rodada, qual commit do dev corresponde ao que está no ar no n8n e move as marcas no-ar/<workflowId>.
// Só lê o n8n (GET). Workflow que não bate com nenhum commit candidato perde a marca e fica sem investigação.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { planejarMarcas, lerBuildsDoDiretorio } = require('../arranque_marcas.cjs');
const { equal } = require('../../../scripts/lib/publicacao_n8n.cjs');
const { gravarMarca, listarMarcas, nomeTagMarca, PREFIXO_MARCA } = require('./marcas.cjs');
const { extrairIdWorkflowDoArquivo } = require('./publicacao.cjs');
const { prepararWorktree } = require('./worktree.cjs');

const WORKFLOW_MOTOR_CORE = 'mlKNPv862H2g3Gap';
// Cerca de 2 s por commit, e só quando o que está no ar, o dev ou as marcas mudaram.
const MAX_COMMITS_ANTERIORES = 40;
const ARQUIVO_BUILD = 'scripts/build_noria_workflows.cjs';
const ARQUIVO_PERFIS = 'n8n/sources/salon/tenant_profiles.cjs';
// O gerador é código do dev: recebe só o que precisa para rodar, nunca as chaves do serviço.
const ENV_DO_BUILD = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'LANG'];

// Só a causa, numa linha: a mensagem de um processo que falhou traz a pilha inteira.
function resumirErro(erro) {
  const linhas = String(erro?.message || erro).split('\n').map((linha) => linha.trim()).filter(Boolean);
  return (linhas.find((linha) => /^\w*Error\b.*:/.test(linha)) || linhas[0] || 'erro desconhecido').slice(0, 300);
}

// Workflow que atende o tenant: o motor próprio, se o perfil tiver um, ou o CORE compartilhado.
function workflowDoTenant(repoDir, slug) {
  const arquivo = path.join(repoDir, ARQUIVO_PERFIS);
  if (!fs.existsSync(arquivo)) return WORKFLOW_MOTOR_CORE;
  delete require.cache[require.resolve(arquivo)];
  const { TENANT_PROFILES = {} } = require(arquivo);
  return (Object.hasOwn(TENANT_PROFILES, slug) && TENANT_PROFILES[slug].workflow_id) || WORKFLOW_MOTOR_CORE;
}

// Nomes dos moldes (NORIA-...--<id>.json) citados pelo gerador e pelos perfis de tenant.
function listarMoldes(dir) {
  const texto = [ARQUIVO_BUILD, ARQUIVO_PERFIS]
    .map((relativo) => path.join(dir, relativo))
    .filter((arquivo) => fs.existsSync(arquivo))
    .map((arquivo) => fs.readFileSync(arquivo, 'utf8'))
    .join('\n');
  return [...new Set(texto.match(/NORIA-[\w-]+--\w+\.json/g) || [])].sort();
}

// Deixa só a versão ativa: um rascunho aberto no editor do n8n não está no ar.
function versaoAtiva(workflow, workflowId) {
  const { activeVersion, ...resto } = workflow;
  if (!Array.isArray(activeVersion?.nodes)) return { ...resto, id: workflowId };
  return {
    ...resto,
    id: workflowId,
    nodes: activeVersion.nodes,
    connections: activeVersion.connections ?? resto.connections ?? {},
  };
}

// Lê todos antes de gravar qualquer um: uma falha no meio não deixa moldes misturados.
async function lerNoAr(n8n, moldes) {
  const lidos = [];
  for (const arquivo of moldes) {
    const workflowId = extrairIdWorkflowDoArquivo(arquivo);
    const workflow = await n8n.obterWorkflow(workflowId);
    if (workflow) lidos.push({ arquivo, workflow: versaoAtiva(workflow, workflowId) });
  }
  return lidos;
}

// Grava por arquivo temporário e renomeia: o publicador pode estar copiando os moldes agora.
function gravarMoldes(repoDir, lidos) {
  const pasta = path.join(repoDir, 'n8n', 'workflows');
  fs.mkdirSync(pasta, { recursive: true });
  for (const { arquivo, workflow } of lidos) {
    const destino = path.join(pasta, arquivo);
    const conteudo = JSON.stringify(workflow, null, 2);
    if (fs.existsSync(destino) && fs.readFileSync(destino, 'utf8') === conteudo) continue;
    const temporario = `${destino}.${process.pid}.tmp`;
    fs.writeFileSync(temporario, conteudo);
    fs.renameSync(temporario, destino);
  }
}

function calcularChave(commit, lidos, marcas) {
  const noAr = lidos.map(({ arquivo, workflow }) => [arquivo, workflow.name, workflow.nodes, workflow.connections]);
  const marcasOrdenadas = Object.entries(marcas).sort(([a], [b]) => a.localeCompare(b));
  return crypto.createHash('sha256').update(JSON.stringify([commit, noAr, marcasOrdenadas])).digest('hex');
}

async function sincronizarNoAr({
  repoDir,
  worktreesDir,
  env = process.env,
  n8n,
  rodar,
  anterior = null,
  remote = 'origin',
  branchDev = 'dev',
  aoLog = () => {},
}) {
  const git = async (args, cwd = repoDir) => String(await rodar('git', args, { cwd, env }) ?? '');
  const refRemota = `refs/remotes/${remote}/${branchDev}`;

  // Sem --no-tags o git poderia trazer de volta uma marca que esta rotina tirou.
  await git(['fetch', '--no-tags', remote, `+refs/heads/${branchDev}:${refRemota}`]);
  const commitDev = (await git(['rev-parse', `${refRemota}^{commit}`])).trim();
  try {
    // Fichas, perfis e simulador são lidos do próprio clone.
    const atual = (await git(['branch', '--show-current'])).trim();
    if (atual === branchDev) await git(['merge', '--ff-only', refRemota]);
  } catch (erro) {
    aoLog(`[vigia] aviso: clone não avançou para o ${branchDev}: ${erro?.message || erro}`);
  }

  fs.mkdirSync(worktreesDir, { recursive: true });
  const pastaRodada = fs.mkdtempSync(path.join(worktreesDir, 'sinc-'));

  async function comCheckout(commit, fn) {
    const dir = path.join(pastaRodada, commit.slice(0, 12));
    try {
      await git(['worktree', 'add', '--detach', dir, commit]);
      return await fn(dir);
    } finally {
      await git(['worktree', 'remove', '--force', dir]).catch(() => {});
    }
  }

  async function gerar(commit) {
    return comCheckout(commit, async (dir) => {
      const prep = prepararWorktree({ repoDir, worktreeDir: dir });
      const saida = path.join(pastaRodada, `saida-${commit.slice(0, 12)}`);
      fs.mkdirSync(saida, { recursive: true });
      const envBase = Object.fromEntries(ENV_DO_BUILD.filter((nome) => env[nome]).map((nome) => [nome, env[nome]]));
      await rodar(process.execPath, [path.join(dir, ARQUIVO_BUILD)], {
        cwd: dir,
        env: { ...envBase, ...prep.env, NORIA_BUILD_OUT_DIR: saida },
      });
      return lerBuildsDoDiretorio(saida);
    });
  }

  try {
    const moldes = await comCheckout(commitDev, async (dir) => listarMoldes(dir));
    const lidos = await lerNoAr(n8n, moldes);
    const lerMarcas = async () => {
      const saida = await git([
        'for-each-ref',
        '--format=%(refname:short) %(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)',
        `refs/tags/${PREFIXO_MARCA}*`,
      ]);
      return listarMarcas(() => saida);
    };
    const marcas = await lerMarcas();
    gravarMoldes(repoDir, lidos);
    if (anterior?.chave && anterior.chave === calcularChave(commitDev, lidos, marcas)) {
      return { chave: anterior.chave, divergentes: anterior.divergentes || [] };
    }

    const live = lidos.map(({ workflow }) => workflow);
    const anteriores = (await git([
      'log', '-n', String(MAX_COMMITS_ANTERIORES), '--format=%H', commitDev, '--',
      'n8n/sources', ARQUIVO_BUILD, 'scripts/lib',
    ])).split(/\s+/).filter(Boolean);
    const candidatos = [...new Set([commitDev, ...Object.values(marcas), ...anteriores])];

    // O dev atual vem primeiro; commits antigos só são gerados enquanto faltar algum workflow.
    const encontrados = new Map();
    let gerenciados = null;
    let ultimaFalha = null;
    for (const commit of candidatos) {
      if (gerenciados && [...gerenciados].every((id) => encontrados.has(id))) break;
      let builds;
      try {
        builds = await gerar(commit);
      } catch (erro) {
        ultimaFalha = erro;
        aoLog(`[vigia] aviso: workflows do commit ${commit.slice(0, 7)} não foram gerados: ${resumirErro(erro)}`);
        continue;
      }
      // A lista de workflows do gerador mais novo que funcionou é a que vale.
      if (!gerenciados) gerenciados = new Set(Object.keys(builds));
      for (const { workflowId } of planejarMarcas({ live, builds, headCommit: commit }).criar) {
        if (gerenciados.has(workflowId) && !encontrados.has(workflowId)) encontrados.set(workflowId, commit);
      }
    }
    if (!gerenciados) throw ultimaFalha || new Error('Nenhum commit do dev gerou os workflows');

    const divergentes = [];
    const comandos = [];
    const coletar = (args) => { comandos.push(args); };
    for (const workflowId of [...gerenciados].sort()) {
      const commit = encontrados.get(workflowId);
      const atual = marcas[`${PREFIXO_MARCA}${workflowId}`];
      if (commit) {
        if (!equal(atual, commit)) gravarMarca(coletar, workflowId, commit);
        continue;
      }
      if (atual) comandos.push(['tag', '-d', nomeTagMarca(workflowId)]);
      divergentes.push({ workflowId, nome: live.find((w) => w.id === workflowId)?.name || workflowId });
    }
    for (const args of comandos) await git(args);

    return { chave: calcularChave(commitDev, lidos, await lerMarcas()), divergentes };
  } finally {
    fs.rmSync(pastaRodada, { recursive: true, force: true });
    await git(['worktree', 'prune']).catch(() => {});
  }
}

module.exports = { sincronizarNoAr, workflowDoTenant, listarMoldes, WORKFLOW_MOTOR_CORE };
