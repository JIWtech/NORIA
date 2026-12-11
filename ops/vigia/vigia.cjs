'use strict';
// Entrada CLI do vigia: monta dependências reais a partir do ambiente e roda uma checagem.

const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  executarChecagem,
  TETO_EXECUCAO_PADRAO_USD,
  TETO_DIA_PADRAO_USD,
} = require('./lib/checagem.cjs');
const { criarClienteSupabase, criarClienteN8n } = require('./lib/coleta.cjs');
const { criarClienteEvolution } = require('./lib/whatsapp.cjs');
const { montarChamada, investigar } = require('./lib/investigador.cjs');
const { lerMarca } = require('./lib/marcas.cjs');

const REGEX_ARQUIVO_WORKFLOW = /--([^/\\]+)\.json$/;
const REGEX_REF_GIT = /^[A-Za-z0-9][A-Za-z0-9._/~^-]*$/;

function lerEnvObrigatoria(env, nome) {
  const valor = env[nome];
  if (typeof valor !== 'string' || !valor.trim()) {
    throw new Error(`Variável de ambiente obrigatória ausente: ${nome}`);
  }
  return valor.trim();
}

function lerNumeroPositivo(env, nome, padrao) {
  const bruto = env[nome];
  if (bruto === undefined || bruto === null || String(bruto).trim() === '') {
    return padrao;
  }
  const numero = Number(bruto);
  if (!Number.isFinite(numero) || numero <= 0) {
    throw new Error(`Variável de ambiente inválida (esperado número positivo): ${nome}`);
  }
  return numero;
}

function validarRefGit(ref, rotulo) {
  if (typeof ref !== 'string' || !REGEX_REF_GIT.test(ref.trim())) {
    throw new Error(`Referência git inválida para ${rotulo}`);
  }
  return ref.trim();
}

function criarExecutorGit(repoDir) {
  return function executarGit(args, opcoes = {}) {
    return execFileSync('git', args, {
      cwd: opcoes.cwd || repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  };
}

// Compara mapas { workflowId -> conteúdo } entre base e branch e devolve IDs alterados.
function compararWorkflowsBuild(mapaBase, mapaBranch) {
  const todosIds = new Set([
    ...Object.keys(mapaBase || {}),
    ...Object.keys(mapaBranch || {}),
  ]);
  const afetados = [];
  for (const id of todosIds) {
    if ((mapaBase || {})[id] !== (mapaBranch || {})[id]) {
      afetados.push(id);
    }
  }
  return afetados.sort();
}

function lerMapaWorkflowsGerados(worktreeDir, fsImpl = fs) {
  const dirWorkflows = path.join(worktreeDir, 'n8n', 'workflows');
  if (!fsImpl.existsSync(dirWorkflows)) return {};

  const mapa = {};
  for (const entrada of fsImpl.readdirSync(dirWorkflows)) {
    const match = REGEX_ARQUIVO_WORKFLOW.exec(entrada);
    if (!match) continue;
    const workflowId = match[1];
    const caminho = path.join(dirWorkflows, entrada);
    mapa[workflowId] = fsImpl.readFileSync(caminho, 'utf8');
  }
  return mapa;
}

function criarWorktreeTemporaria(git, worktreesBaseDir, ref, prefixo) {
  fs.mkdirSync(worktreesBaseDir, { recursive: true });
  const id = crypto.randomBytes(6).toString('hex');
  const dir = path.join(worktreesBaseDir, `${prefixo}-${id}`);
  git(['worktree', 'add', '--detach', dir, ref]);

  return {
    dir,
    limpar: () => {
      try {
        git(['worktree', 'remove', '--force', dir]);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

function criarCalculadorWorkflowsAfetados({ git, worktreesBaseDir, executarBuild }) {
  const rodarBuild =
    executarBuild ||
    ((cwd) => {
      execFileSync(process.execPath, ['scripts/build_noria_workflows.cjs'], {
        cwd,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    });

  return async function calcularWorkflowsAfetados(base, branch) {
    const refBase = validarRefGit(base || 'HEAD', 'base');
    const refBranch = validarRefGit(branch, 'branch');

    let wtBase = null;
    let wtBranch = null;
    try {
      wtBase = criarWorktreeTemporaria(git, worktreesBaseDir, refBase, 'diff-base');
      wtBranch = criarWorktreeTemporaria(git, worktreesBaseDir, refBranch, 'diff-branch');

      rodarBuild(wtBase.dir);
      rodarBuild(wtBranch.dir);

      const mapaBase = lerMapaWorkflowsGerados(wtBase.dir);
      const mapaBranch = lerMapaWorkflowsGerados(wtBranch.dir);
      return compararWorkflowsBuild(mapaBase, mapaBranch);
    } finally {
      if (wtBranch) wtBranch.limpar();
      if (wtBase) wtBase.limpar();
    }
  };
}

function carregarMontarFicha() {
  try {
    const mod = require('./lib/ficha_tenant.cjs');
    return typeof mod.montarFicha === 'function' ? mod.montarFicha : null;
  } catch {
    return null;
  }
}

function carregarFonteDadosSimulador() {
  return require('../../scripts/simulador/lib/fonte_dados.cjs');
}

// Monta as dependências reais da checagem a partir das variáveis de ambiente.
function montarDependencias(env = process.env) {
  const supabaseUrl = lerEnvObrigatoria(env, 'SUPABASE_URL');
  const supabaseKey = lerEnvObrigatoria(env, 'SUPABASE_SERVICE_ROLE_KEY');
  const n8nBaseUrl = lerEnvObrigatoria(env, 'N8N_BASE_URL');
  const n8nApiKey = lerEnvObrigatoria(env, 'N8N_API_KEY');
  const evoBaseUrl = lerEnvObrigatoria(env, 'EVOLUTION_BASE_URL');
  const evoApiKey = lerEnvObrigatoria(env, 'EVOLUTION_API_KEY');
  const evoInstancia = lerEnvObrigatoria(env, 'EVOLUTION_INSTANCE');
  const grupoJid = (env.NORIA_VIGIA_GRUPO_JID || env.VIGIA_GRUPO_JID || '').trim();
  if (!grupoJid) {
    throw new Error('Variável de ambiente obrigatória ausente: NORIA_VIGIA_GRUPO_JID');
  }

  const vigiaHome = (env.NORIA_VIGIA_HOME || path.join(os.homedir(), '.noria-vigia')).trim();
  const repoDir = (env.NORIA_VIGIA_REPO_DIR || path.resolve(__dirname, '../..')).trim();
  // Worktrees e pacotes ficam fora de NORIA_VIGIA_HOME, que tem leitura bloqueada no sandbox.
  const pacotesDir = (
    env.NORIA_VIGIA_PACOTES_DIR || path.join(os.tmpdir(), 'noria-vigia-pacotes')
  ).trim();
  const worktreesDir = (
    env.NORIA_VIGIA_WORKTREES_DIR || path.join(os.tmpdir(), 'noria-vigia-worktrees')
  ).trim();

  const fonteDados = carregarFonteDadosSimulador();
  const simuladorDir = (
    env.NORIA_SIMULADOR_DIR || fonteDados.diretorioPadrao({ env })
  ).trim();

  const tetoExecucaoUsd = lerNumeroPositivo(
    env,
    'NORIA_VIGIA_TETO_EXECUCAO_USD',
    TETO_EXECUCAO_PADRAO_USD,
  );
  const tetoDiaUsd = lerNumeroPositivo(
    env,
    'NORIA_VIGIA_TETO_DIA_USD',
    TETO_DIA_PADRAO_USD,
  );
  const timeoutMs = lerNumeroPositivo(env, 'NORIA_VIGIA_TIMEOUT_MS', 50 * 60 * 1000);

  const git = criarExecutorGit(repoDir);
  const montarFicha = carregarMontarFicha();

  const workflowBasePadrao = (env.NORIA_VIGIA_WORKFLOW_BASE || '').trim();
  const basePadrao = workflowBasePadrao ? lerMarca(git, workflowBasePadrao) : null;

  return {
    estadoArquivo: path.join(vigiaHome, 'estado.json'),
    travaArquivo: path.join(vigiaHome, 'vigia.lock'),
    supabase: criarClienteSupabase({ url: supabaseUrl, chave: supabaseKey }),
    n8n: criarClienteN8n({ baseUrl: n8nBaseUrl, chave: n8nApiKey }),
    whatsapp: criarClienteEvolution({
      baseUrl: evoBaseUrl,
      chave: evoApiKey,
      instancia: evoInstancia,
    }),
    grupoJid,
    git,
    basePadrao,
    simuladorDir,
    tetoExecucaoUsd,
    tetoDiaUsd,
    atualizarCopiaSimulador: async (tenant) => {
      if (typeof fonteDados.atualizarCopiaDoTenant !== 'function') {
        throw new Error('atualizarCopiaDoTenant indisponível em fonte_dados.cjs');
      }
      await fonteDados.atualizarCopiaDoTenant({
        slug: tenant,
        supabaseUrl,
        chaveServico: supabaseKey,
        dir: simuladorDir,
      });
    },
    prepararWorktree: async ({ base, branch }) => {
      const refBase = validarRefGit(base || 'HEAD', 'base');
      const refBranch = validarRefGit(branch, 'branch');
      const commitBase = git(['rev-parse', `${refBase}^{commit}`]).trim();
      const pastaSegura = refBranch.replace(/[^A-Za-z0-9._-]/g, '_');
      const worktree = path.join(worktreesDir, pastaSegura);

      fs.mkdirSync(worktreesDir, { recursive: true });
      git(['worktree', 'add', '-b', refBranch, worktree, commitBase]);

      return {
        worktree,
        branch: refBranch,
        base: commitBase,
        limpar: () => {
          try {
            git(['worktree', 'remove', '--force', worktree]);
          } finally {
            fs.rmSync(worktree, { recursive: true, force: true });
          }
        },
      };
    },
    prepararPacote: async ({
      grupo,
      tenant,
      infraestrutura,
      branch,
      base,
      marcas,
      desatualizada,
    }) => {
      fs.mkdirSync(pacotesDir, { recursive: true });
      const id = crypto.randomBytes(6).toString('hex');
      const arquivo = path.join(pacotesDir, `caso-${id}.json`);
      const ficha =
        !infraestrutura && montarFicha && tenant
          ? montarFicha({ raiz: repoDir, slug: tenant, marcas })
          : null;

      const pacote = {
        tenant,
        infraestrutura: Boolean(infraestrutura),
        assinatura: grupo.assinatura,
        ocorrencias: grupo.ocorrencias,
        ultimo: grupo.ultimo instanceof Date ? grupo.ultimo.toISOString() : grupo.ultimo,
        exemplos: grupo.exemplos || [],
        branch,
        base,
        marcas: marcas || {},
        ficha,
        desatualizada: desatualizada
          ? {
              codigo: desatualizada.codigo,
              branch: desatualizada.branch,
              base: desatualizada.base,
              workflows: desatualizada.workflows,
            }
          : null,
      };

      fs.writeFileSync(arquivo, JSON.stringify(pacote, null, 2), 'utf8');
      return arquivo;
    },
    investigador: async ({ worktree, pacoteArquivo, tetoUsd, simuladorDir: dirSim }) => {
      const chamada = montarChamada({
        worktree,
        pacoteArquivo,
        tetoUsd,
        simuladorDir: dirSim || simuladorDir,
        env,
      });
      return investigar({ chamada, timeoutMs });
    },
    calcularWorkflowsAfetados: criarCalculadorWorkflowsAfetados({
      git,
      worktreesBaseDir: worktreesDir,
    }),
  };
}

async function executarCli(env = process.env) {
  const deps = montarDependencias(env);
  return executarChecagem(deps);
}

if (require.main === module) {
  executarCli()
    .then((resumo) => {
      console.log(JSON.stringify(resumo));
    })
    .catch((erro) => {
      console.error(erro instanceof Error ? erro.message : String(erro));
      process.exitCode = 1;
    });
}

module.exports = {
  montarDependencias,
  executarCli,
  compararWorkflowsBuild,
  lerMapaWorkflowsGerados,
  criarCalculadorWorkflowsAfetados,
};
