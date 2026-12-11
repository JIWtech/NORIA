'use strict';
// Arranque das marcas git no-ar/<workflowId> comparando o build do HEAD com o n8n ao vivo (somente leitura).

const { execFile, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { normalize, equal } = require('../../scripts/lib/publicacao_n8n.cjs');
const { gravarMarca } = require('./lib/marcas.cjs');
const { extrairIdWorkflowDoArquivo } = require('./lib/publicacao.cjs');
const { ocultarSegredos, coletarSegredos } = require('./lib/sanitizar.cjs');

const TIMEOUT_N8N_MS = 30000;

function exigirEnv(env, nome) {
  const valor = env?.[nome];
  if (typeof valor !== 'string' || !valor.trim()) {
    throw new Error(`Variável de ambiente obrigatória ausente: ${nome}`);
  }
  return valor.trim();
}

function resumirNoParaComparacao(node) {
  const temJsCode = typeof node.parameters?.jsCode === 'string';
  return {
    id: node.id ?? null,
    name: node.name ?? null,
    type: node.type ?? null,
    jsCode: temJsCode ? normalize(node.parameters.jsCode) : null,
  };
}

// Extrai estrutura estável de todos os nós (id, nome, tipo e jsCode normalizado), independente da ordem.
function extrairEstruturaNos(nodes) {
  if (!Array.isArray(nodes)) return null;
  const mapa = {};
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (!node || typeof node !== 'object') return null;
    const chave = node.id || node.name || `idx:${i}`;
    const chaveUnica = Object.prototype.hasOwnProperty.call(mapa, chave)
      ? `${chave}#${i}`
      : chave;
    mapa[chaveUnica] = resumirNoParaComparacao(node);
  }
  return { total: nodes.length, nos: mapa };
}

function obterNosLive(workflowLive) {
  if (!workflowLive || typeof workflowLive !== 'object') return null;
  if (Array.isArray(workflowLive.activeVersion?.nodes)) {
    return workflowLive.activeVersion.nodes;
  }
  return Array.isArray(workflowLive.nodes) ? workflowLive.nodes : null;
}

function obterConexoesLive(workflowLive) {
  if (!workflowLive || typeof workflowLive !== 'object') return null;
  if (workflowLive.activeVersion && workflowLive.activeVersion.connections !== undefined) {
    return workflowLive.activeVersion.connections ?? {};
  }
  return workflowLive.connections ?? {};
}

function obterConexoesBuild(workflowBuild) {
  if (!workflowBuild || typeof workflowBuild !== 'object') return null;
  return workflowBuild.connections ?? {};
}

function workflowsCompativeis(itemLive, itemBuild) {
  const nosLive = extrairEstruturaNos(obterNosLive(itemLive));
  const nosBuild = extrairEstruturaNos(itemBuild?.nodes);
  if (!nosLive || !nosBuild) return false;
  if (!equal(nosLive, nosBuild)) return false;

  const conexoesLive = obterConexoesLive(itemLive);
  const conexoesBuild = obterConexoesBuild(itemBuild);
  return equal(conexoesLive, conexoesBuild);
}

// Compara workflows live do n8n com builds locais e decide quais recebem marca no-ar/<workflowId>.
function planejarMarcas({ live, builds, headCommit } = {}) {
  if (typeof headCommit !== 'string' || !headCommit.trim()) {
    throw new Error('headCommit é obrigatório para planejar marcas');
  }
  if (!Array.isArray(live)) {
    throw new Error('live deve ser uma lista de workflows');
  }

  const commit = headCommit.trim();
  const mapaBuilds = builds && typeof builds === 'object' ? builds : {};
  const criar = [];
  const divergentes = [];
  const vistos = new Set();

  for (const itemLive of live) {
    const workflowId = typeof itemLive?.id === 'string' ? itemLive.id.trim() : '';
    if (!workflowId || vistos.has(workflowId)) continue;
    vistos.add(workflowId);

    const itemBuild = mapaBuilds[workflowId];
    if (!itemBuild) {
      divergentes.push(workflowId);
      continue;
    }

    if (workflowsCompativeis(itemLive, itemBuild)) {
      criar.push({ workflowId, commit });
    } else {
      divergentes.push(workflowId);
    }
  }

  for (const workflowId of Object.keys(mapaBuilds)) {
    if (!vistos.has(workflowId)) {
      divergentes.push(workflowId);
    }
  }

  return { criar, divergentes };
}

// Cliente somente leitura (GET) do n8n para obter a definição atual de um workflow.
function criarClienteN8nLeitura({
  baseUrl,
  chave,
  fetchImpl = globalThis.fetch,
  timeoutMs = TIMEOUT_N8N_MS,
} = {}) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw new Error('N8N_BASE_URL ausente para leitura de workflows');
  }
  if (typeof chave !== 'string' || !chave.trim()) {
    throw new Error('N8N_API_KEY ausente para leitura de workflows');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl inválido para cliente n8n');
  }

  const baseLimpa = baseUrl.trim().replace(/\/+$/, '');
  const chaveLimpa = chave.trim();
  const segredos = [chaveLimpa];

  async function obterWorkflow(workflowId) {
    const endpoint = `/workflows/${encodeURIComponent(workflowId)}`;
    const url = `${baseLimpa}/api/v1${endpoint}`;

    let resposta;
    try {
      resposta = await fetchImpl(url, {
        method: 'GET',
        headers: {
          'X-N8N-API-KEY': chaveLimpa,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (erro) {
      const detalhe = ocultarSegredos(erro?.message || 'falha de rede', segredos);
      throw new Error(`Falha ao consultar n8n (GET ${endpoint}): ${detalhe}`);
    }

    if (resposta && resposta.status === 404) {
      return null;
    }

    if (!resposta || !resposta.ok) {
      const status = resposta?.status ?? 'desconhecido';
      let trecho = '';
      try {
        trecho = typeof resposta?.text === 'function' ? (await resposta.text()).slice(0, 300) : '';
      } catch {
        trecho = '';
      }
      const detalhe = ocultarSegredos(trecho, segredos);
      throw new Error(
        `n8n GET ${endpoint} HTTP ${status}${detalhe ? `: ${detalhe}` : ''}`,
      );
    }

    return resposta.json();
  }

  return Object.freeze({ obterWorkflow });
}

function lerBuildsDoDiretorio(dirBase, fsImpl = fs) {
  const pasta = path.join(dirBase, 'n8n', 'workflows');
  if (!fsImpl.existsSync(pasta)) {
    throw new Error('Diretório de build n8n/workflows não encontrado');
  }

  const builds = {};
  for (const nome of fsImpl.readdirSync(pasta)) {
    const workflowId = extrairIdWorkflowDoArquivo(nome);
    if (!workflowId) continue;
    const conteudo = fsImpl.readFileSync(path.join(pasta, nome), 'utf8');
    builds[workflowId] = JSON.parse(conteudo);
  }
  return builds;
}

function rodarProcessoPadrao(comando, args, opcoes = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      comando,
      args,
      {
        cwd: opcoes.cwd,
        env: opcoes.env,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: opcoes.timeoutMs ?? 120000,
      },
      (erro, stdout, stderr) => {
        if (erro) {
          const detalhe = (stderr || stdout || erro.message || '').trim();
          reject(new Error(detalhe || `Falha ao executar ${comando}`));
          return;
        }
        resolve(stdout);
      },
    );
  });
}

function criarGitPadrao(repoDir) {
  return function executarGit(args) {
    return execFileSync('git', args, {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  };
}

function formatarPlano(plano, { aplicado = false } = {}) {
  const linhas = [];
  const cabecalhoCriar = aplicado
    ? `Marcas criadas localmente (${plano.criar.length}):`
    : `Marcas a criar (${plano.criar.length}):`;
  linhas.push(cabecalhoCriar);

  if (plano.criar.length === 0) {
    linhas.push('  (nenhuma)');
  } else {
    for (const item of plano.criar) {
      linhas.push(`  - no-ar/${item.workflowId} -> ${item.commit}`);
    }
  }

  linhas.push(`Workflows divergentes sem marca (${plano.divergentes.length}):`);
  if (plano.divergentes.length === 0) {
    linhas.push('  (nenhum)');
  } else {
    for (const workflowId of plano.divergentes) {
      linhas.push(`  - ${workflowId}`);
    }
  }

  if (aplicado) {
    linhas.push(
      "Tags criadas apenas localmente. Para enviar ao GitHub, execute: git push origin 'refs/tags/no-ar/*'",
    );
  } else {
    linhas.push('Modo simulação: nenhuma tag foi criada. Rode com --aplicar para gravar localmente.');
  }

  return linhas.join('\n');
}

// Executa o arranque das marcas: build em diretório temporário, GET no n8n e gravação opcional local.
async function executarArranque({
  env = process.env,
  aplicar = false,
  repoDir,
  fetchImpl,
  rodar = rodarProcessoPadrao,
  git,
  fsImpl = fs,
  gravarMarcaFn = gravarMarca,
  saida = (texto) => console.log(texto),
} = {}) {
  const baseUrl = exigirEnv(env, 'N8N_BASE_URL');
  const chave = exigirEnv(env, 'N8N_API_KEY');
  const dirRepo = (
    repoDir ||
    env.NORIA_VIGIA_REPO ||
    env.NORIA_VIGIA_REPO_DIR ||
    path.resolve(__dirname, '../..')
  ).trim();
  const gitExec = typeof git === 'function' ? git : criarGitPadrao(dirRepo);
  const headCommit = String(gitExec(['rev-parse', 'HEAD'])).trim();

  const tempDir = fsImpl.mkdtempSync(path.join(os.tmpdir(), 'noria-arranque-'));
  try {
    const scriptBuild = path.join(dirRepo, 'scripts', 'build_noria_workflows.cjs');
    await rodar(process.execPath, [scriptBuild], {
      cwd: dirRepo,
      env: { ...env, NORIA_BUILD_OUT_DIR: tempDir },
    });

    const builds = lerBuildsDoDiretorio(tempDir, fsImpl);
    const clienteN8n = criarClienteN8nLeitura({ baseUrl, chave, fetchImpl });

    const live = [];
    for (const workflowId of Object.keys(builds).sort()) {
      const wfLive = await clienteN8n.obterWorkflow(workflowId);
      if (wfLive) {
        live.push({ ...wfLive, id: wfLive.id || workflowId });
      }
    }

    const plano = planejarMarcas({ live, builds, headCommit });

    if (aplicar) {
      for (const { workflowId, commit } of plano.criar) {
        gravarMarcaFn(gitExec, workflowId, commit);
      }
    }

    saida(formatarPlano(plano, { aplicado: Boolean(aplicar) }));
    return { ...plano, aplicado: Boolean(aplicar) };
  } finally {
    fsImpl.rmSync(tempDir, { recursive: true, force: true });
  }
}

function interpretarArgs(argv) {
  let aplicar = false;
  for (const arg of argv) {
    if (arg === '--aplicar') {
      aplicar = true;
    } else {
      throw new Error(`Argumento não reconhecido: ${arg}. Uso: node ops/vigia/arranque_marcas.cjs [--aplicar]`);
    }
  }
  return { aplicar };
}

if (require.main === module) {
  Promise.resolve()
    .then(() => interpretarArgs(process.argv.slice(2)))
    .then(({ aplicar }) => executarArranque({ env: process.env, aplicar }))
    .catch((erro) => {
      const segredos = coletarSegredos(process.env);
      const mensagem = ocultarSegredos(erro?.message || String(erro), segredos);
      console.error(`[arranque_marcas] erro: ${mensagem}`);
      process.exitCode = 1;
    });
}

module.exports = {
  planejarMarcas,
  criarClienteN8nLeitura,
  lerBuildsDoDiretorio,
  formatarPlano,
  executarArranque,
};
