'use strict';
// Entrada CLI do vigia: monta dependências reais a partir do ambiente e roda uma checagem.

const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const {
  executarChecagem,
  obterCommitMaisRecenteDasMarcas,
  RODADA_PULADA,
  TETO_EXECUCAO_PADRAO_USD,
  TETO_DIA_PADRAO_USD,
} = require('./lib/checagem.cjs');
const { montarChamadaConversa } = require('./lib/conversa_claude.cjs');
const { montarRetrato } = require('./lib/retrato_tenant.cjs');
const { listarMarcas } = require('./lib/marcas.cjs');
const { carregarEstado } = require('./lib/estado.cjs');
const { criarClienteSupabase, criarClienteN8n } = require('./lib/coleta.cjs');
const { criarClienteEvolution } = require('./lib/whatsapp.cjs');
const { criarMensageiro } = require('./lib/caixa_saida.cjs');
const { montarChamada, investigar } = require('./lib/investigador.cjs');
const { prepararWorktree: prepararWorktreeBuild } = require('./lib/worktree.cjs');
const { resolverCaminhos } = require('./lib/caminhos.cjs');
const { comTravaGitSync, serializarGit } = require('./lib/trava_git.cjs');
const { sincronizarNoAr, workflowDoTenant } = require('./lib/sincronizacao.cjs');
const { criarClienteN8nLeitura } = require('./arranque_marcas.cjs');
const { rodarPadrao } = require('./lib/publicacao.cjs');
const { ocultarSegredos, coletarSegredos } = require('./lib/sanitizar.cjs');
const { horariosDoGrupo } = require('./lib/hora_brasilia.cjs');
const {
  modoPacote,
  lerUsuarioIsolado,
  comandoIsolado,
  ambienteDeBuild,
  liberarParaGrupo,
} = require('./lib/usuario_isolado.cjs');
const { registrarCommitPendente, problemasNoDiff } = require('./lib/commit_vigia.cjs');
const { criarCotacaoDolar } = require('./lib/cotacao.cjs');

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

// Cada comando git passa pela trava compartilhada com o publicador (mesmo clone, mesmas worktrees e tags).
function criarExecutorGit(repoDir, travaGitArquivo, { execFileSyncImpl = execFileSync } = {}) {
  return function executarGit(args, opcoes = {}) {
    const rodar = () => execFileSyncImpl('git', args, {
      cwd: opcoes.cwd || repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return travaGitArquivo ? comTravaGitSync(travaGitArquivo, rodar) : rodar();
  };
}

// Estado com a mesma trava curta que o publicador usa (resolverCaminhos.travaEstadoArquivo).
function criarEstadoComTrava(travaEstadoArquivo, estadoMod = require('./lib/estado.cjs')) {
  return {
    ...estadoMod,
    atualizarEstado: (arquivo, fn, opcoes = {}) =>
      estadoMod.atualizarEstado(arquivo, fn, { travaArquivo: travaEstadoArquivo, ...opcoes }),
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
    // O build da branch roda em outro usuário: link no lugar do JSON faria o vigia ler arquivo dele.
    if (typeof fsImpl.lstatSync === 'function' && !fsImpl.lstatSync(caminho).isFile()) {
      throw new Error(`workflow gerado não é arquivo comum: ${caminho}`);
    }
    mapa[workflowId] = fsImpl.readFileSync(caminho, 'utf8');
  }
  return mapa;
}

// Sanitiza recursivamente strings do pacote para nunca vazar segredos do ambiente.
function sanitizarValorPacote(valor, segredos) {
  if (valor === null || valor === undefined) return valor;
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : valor.toISOString();
  }
  if (typeof valor === 'string') {
    return ocultarSegredos(valor, segredos);
  }
  if (Array.isArray(valor)) {
    return valor.map((item) => sanitizarValorPacote(item, segredos));
  }
  if (typeof valor === 'object') {
    const copia = {};
    for (const [chave, item] of Object.entries(valor)) {
      copia[chave] = sanitizarValorPacote(item, segredos);
    }
    return copia;
  }
  return valor;
}

function criarWorktreeTemporaria(
  git,
  worktreesBaseDir,
  ref,
  prefixo,
  { repoDir, fsImpl = fs, prepararWorktreeImpl = prepararWorktreeBuild } = {},
) {
  fsImpl.mkdirSync(worktreesBaseDir, { recursive: true });
  const id = crypto.randomBytes(6).toString('hex');
  const dir = path.join(worktreesBaseDir, `${prefixo}-${id}`);
  git(['worktree', 'add', '--detach', dir, ref]);

  const limpar = () => {
    try {
      git(['worktree', 'remove', '--force', dir]);
    } finally {
      fsImpl.rmSync(dir, { recursive: true, force: true });
    }
  };

  let envBuild = {};
  if (repoDir) {
    try {
      const prep = prepararWorktreeImpl({ repoDir, worktreeDir: dir, fsImpl });
      envBuild = prep?.env || {};
    } catch (erro) {
      limpar();
      throw erro;
    }
  }

  return { dir, env: envBuild, limpar };
}

function criarCalculadorWorkflowsAfetados({
  git,
  worktreesBaseDir,
  repoDir,
  executarBuild,
  fsImpl = fs,
  prepararWorktreeImpl = prepararWorktreeBuild,
  env = process.env,
  execFileSyncImpl = execFileSync,
}) {
  const isolado = lerUsuarioIsolado(env);
  // Base: código no ar, no vigia. Branch: código da correção, no usuário isolado. Os dois sem senhas.
  const rodarBuild =
    executarBuild ||
    ((cwd, envExtra = {}, { daCorrecao = false } = {}) => {
      const ambiente = ambienteDeBuild(env, envExtra);
      const isoladoDaVez = daCorrecao ? isolado : null;
      if (isoladoDaVez) liberarParaGrupo(cwd, { execFileSyncImpl });
      const chamada = comandoIsolado(isoladoDaVez, process.execPath, ['scripts/build_noria_workflows.cjs'], ambiente);
      execFileSyncImpl(chamada.comando, chamada.args, {
        cwd,
        env: chamada.env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    });

  return async function calcularWorkflowsAfetados(base, branch) {
    const refBase = validarRefGit(base, 'base');
    const refBranch = validarRefGit(branch, 'branch');

    let wtBase = null;
    let wtBranch = null;
    try {
      wtBase = criarWorktreeTemporaria(git, worktreesBaseDir, refBase, 'diff-base', {
        repoDir,
        fsImpl,
        prepararWorktreeImpl,
      });
      wtBranch = criarWorktreeTemporaria(git, worktreesBaseDir, refBranch, 'diff-branch', {
        repoDir,
        fsImpl,
        prepararWorktreeImpl,
      });

      rodarBuild(wtBase.dir, wtBase.env, { daCorrecao: false });
      rodarBuild(wtBranch.dir, wtBranch.env, { daCorrecao: true });

      const mapaBase = lerMapaWorkflowsGerados(wtBase.dir, fsImpl);
      const mapaBranch = lerMapaWorkflowsGerados(wtBranch.dir, fsImpl);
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

function montarFichaComSeguranca(montarFicha, repoDir, slug, marcas, aoLog, segredos) {
  if (!montarFicha || !slug) return null;
  try {
    return montarFicha({ raiz: repoDir, slug, marcas });
  } catch (erro) {
    const msg = ocultarSegredos(erro instanceof Error ? erro.message : String(erro), segredos);
    aoLog(`[vigia] aviso: não foi possível montar ficha para ${slug}: ${msg}`);
    return null;
  }
}

// Monta as dependências reais da checagem a partir das variáveis de ambiente.
function montarDependencias(env = process.env, opcoes = {}) {
  const fsImpl = opcoes.fsImpl || fs;
  const aoLog = typeof opcoes.aoLog === 'function' ? opcoes.aoLog : (msg) => console.warn(msg);
  const montarChamadaImpl = opcoes.montarChamadaImpl || montarChamada;
  const investigarImpl = opcoes.investigarImpl || investigar;
  const prepararWorktreeImpl = opcoes.prepararWorktreeImpl || prepararWorktreeBuild;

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

  const caminhos = resolverCaminhos(env);
  const {
    vigiaHome,
    estadoArquivo,
    travaArquivo,
    travaEstadoArquivo,
    travaGitArquivo,
    pacotesDir,
    worktreesDir,
    repoDir,
  } = caminhos;
  const segredos = coletarSegredos(env);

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

  const git = opcoes.git || criarExecutorGit(repoDir, travaGitArquivo);
  const estado = opcoes.estado || criarEstadoComTrava(travaEstadoArquivo);
  const montarFicha = opcoes.montarFicha !== undefined ? opcoes.montarFicha : carregarMontarFicha();

  return {
    estadoArquivo,
    travaArquivo,
    estado,
    repoDir,
    env,
    segredos,
    aoLog,
    fsImpl,
    montarFicha,
    supabase: criarClienteSupabase({ url: supabaseUrl, chave: supabaseKey }),
    n8n: criarClienteN8n({ baseUrl: n8nBaseUrl, chave: n8nApiKey }),
    whatsapp: criarMensageiro({
      cliente: criarClienteEvolution({ baseUrl: evoBaseUrl, chave: evoApiKey, instancia: evoInstancia }),
      atualizar: (fn) => estado.atualizarEstado(estadoArquivo, fn),
      estadoMod: estado,
      aoLog,
    }),
    grupoJid,
    git,
    // Antes de investigar: puxa o dev, lê o que está no ar e move as marcas no-ar/*.
    sincronizar: (anterior) => sincronizarNoAr({
      repoDir,
      worktreesDir,
      env,
      n8n: criarClienteN8nLeitura({ baseUrl: n8nBaseUrl, chave: n8nApiKey }),
      rodar: serializarGit(rodarPadrao, travaGitArquivo),
      anterior,
      aoLog: (msg) => aoLog(ocultarSegredos(msg, segredos)),
    }),
    workflowDoTenant: (slug) => workflowDoTenant(repoDir, slug),
    simuladorDir,
    tetoExecucaoUsd,
    tetoDiaUsd,
    // Custo em reais nas mensagens: PTAX do Banco Central, uma busca por dia no processo.
    cotacaoDolar: opcoes.cotacaoDolar || criarCotacaoDolar({ env, aoLog: (msg) => aoLog(ocultarSegredos(msg, segredos)) }),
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
      const refBase = validarRefGit(base, 'base');
      const refBranch = validarRefGit(branch, 'branch');
      const commitBase = git(['rev-parse', `${refBase}^{commit}`]).trim();
      const pastaSegura = refBranch.replace(/[^A-Za-z0-9._-]/g, '_');
      const worktree = path.join(worktreesDir, pastaSegura);

      fsImpl.mkdirSync(worktreesDir, { recursive: true });
      git(['worktree', 'add', '-b', refBranch, worktree, commitBase]);

      const limpar = () => {
        try {
          git(['worktree', 'remove', '--force', worktree]);
        } finally {
          fsImpl.rmSync(worktree, { recursive: true, force: true });
        }
      };

      let prep;
      try {
        prep = prepararWorktreeImpl({ repoDir, worktreeDir: worktree, fsImpl });
        if (lerUsuarioIsolado(env)) liberarParaGrupo(worktree);
      } catch (erro) {
        limpar();
        throw erro;
      }

      return {
        worktree,
        branch: refBranch,
        base: commitBase,
        env: prep?.env || {},
        limpar,
      };
    },
    prepararPacote: async ({
      grupo,
      tenant,
      infraestrutura,
      branch,
      base,
      marcas,
      ficha: fichaRecebida,
      desatualizada,
    }) => {
      fsImpl.mkdirSync(pacotesDir, { recursive: true });
      const id = crypto.randomBytes(6).toString('hex');
      const arquivo = path.join(pacotesDir, `caso-${id}.json`);
      const ficha =
        fichaRecebida !== undefined
          ? fichaRecebida
          : !infraestrutura
            ? montarFichaComSeguranca(montarFicha, repoDir, tenant, marcas, aoLog, segredos)
            : null;

      const horarios = horariosDoGrupo(grupo);
      const pacote = {
        tenant,
        infraestrutura: Boolean(infraestrutura),
        assinatura: ocultarSegredos(grupo.assinatura, segredos),
        ocorrencias: grupo.ocorrencias,
        ultimo: grupo.ultimo instanceof Date ? grupo.ultimo.toISOString() : grupo.ultimo,
        ultimoBrasilia: horarios.ultimoBrasilia,
        exemplos: sanitizarValorPacote(horarios.exemplos, segredos),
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

      fsImpl.writeFileSync(arquivo, JSON.stringify(pacote, null, 2), {
        encoding: 'utf8',
        mode: modoPacote(env),
      });
      return arquivo;
    },
    investigador: async ({ worktree, pacoteArquivo, tetoUsd, simuladorDir: dirSim }) => {
      const chamada = montarChamadaImpl({
        worktree,
        pacoteArquivo,
        tetoUsd,
        simuladorDir: dirSim || simuladorDir,
        vigiaHome,
        env,
      });
      return investigarImpl({ chamada, timeoutMs });
    },
    // Instância única do serviço (semáforo e reservas); ausente pela CLI, a checagem cria a sua.
    limites: opcoes.limites,
    // Remove a worktree de uma conversa encerrada; só aceita pastas dentro de worktreesDir.
    removerWorktree: async (caminho) => {
      const raiz = path.resolve(worktreesDir);
      const alvo = path.resolve(String(caminho || ''));
      if (!alvo.startsWith(raiz + path.sep)) {
        throw new Error('worktree fora da pasta de worktrees do vigia');
      }
      // Um deploy apaga as pastas, mas o clone no volume ainda as lista.
      if (!fsImpl.existsSync(alvo)) {
        git(['worktree', 'prune']);
        return;
      }
      try {
        git(['worktree', 'remove', '--force', alvo]);
      } finally {
        fsImpl.rmSync(alvo, { recursive: true, force: true });
      }
    },
    // O vigia grava o commit do que o investigador deixou na worktree (`mensagem`) e confere tudo o que
    // a correção mudou desde a base (`base`), inclusive commits antigos.
    resolverCommit: async (branch, { mensagem, base } = {}) => {
      const refBranch = validarRefGit(branch, 'branch');
      if (mensagem) registrarCommitPendente({ git, branch: refBranch, mensagem, fsImpl });
      const commit = git(['rev-parse', `${refBranch}^{commit}`]).trim();
      if (base) {
        const refBase = validarRefGit(base, 'base');
        const problemas = problemasNoDiff(git(['diff', '--raw', '-z', '--no-renames', refBase, commit]));
        if (problemas.length > 0) throw new Error(`correção recusada: ${problemas.join('; ')}`);
      }
      return commit;
    },
    calcularWorkflowsAfetados: criarCalculadorWorkflowsAfetados({
      git,
      repoDir,
      worktreesBaseDir: worktreesDir,
      fsImpl,
      prepararWorktreeImpl,
      env,
    }),
    // Com usuário isolado, a pasta de trabalho da worktree é a única coisa do repositório que ele grava.
    liberarWorktree: (worktree) => {
      if (lerUsuarioIsolado(env)) liberarParaGrupo(worktree);
    },
  };
}

const TETO_CONVERSA_PADRAO_USD = 1;
const TIMEOUT_PERGUNTA_MS = 10 * 60 * 1000;

function diaLocal(agora) {
  return new Date(agora.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// Dependências reais da conversa com a IA no grupo (servico.cjs cria o conversador com elas).
function montarDependenciasConversa(env = process.env, opcoes = {}) {
  const base = montarDependencias(env, opcoes);
  const { vigiaHome, worktreesDir } = resolverCaminhos(env);
  const fsImpl = base.fsImpl;
  const agora = typeof opcoes.agora === 'function' ? opcoes.agora : () => new Date();
  const investigarImpl = opcoes.investigarImpl || investigar;
  const prepararWorktreeImpl = opcoes.prepararWorktreeImpl || prepararWorktreeBuild;
  const timeoutAjusteMs = lerNumeroPositivo(env, 'NORIA_VIGIA_TIMEOUT_MS', 50 * 60 * 1000);

  // Um deploy apaga as pastas, mas o clone no volume ainda as lista: sem o prune, o add é recusado.
  function adicionarWorktree(...args) {
    fsImpl.mkdirSync(worktreesDir, { recursive: true });
    base.git(['worktree', 'prune']);
    base.git(['worktree', 'add', ...args]);
  }

  // A pasta de trabalho é liberada ao investigador só depois de pronta (moldes copiados pelo vigia).
  function liberar(worktree) {
    if (typeof base.liberarWorktree === 'function') base.liberarWorktree(worktree);
  }

  function adicionarWorktreeGeral(worktree) {
    const commit = obterCommitMaisRecenteDasMarcas(listarMarcas(base.git), { git: base.git });
    if (!commit) throw new Error('Nenhuma marca no-ar/* para a conversa geral');
    adicionarWorktree('--detach', worktree, commit);
  }

  return {
    estadoArquivo: base.estadoArquivo,
    estadoMod: base.estado,
    whatsapp: opcoes.whatsapp || base.whatsapp,
    grupoJid: base.grupoJid,
    limites: opcoes.limites,
    segredos: base.segredos,
    aoLog: base.aoLog,
    agora,
    tetoConversaUsd: lerNumeroPositivo(env, 'NORIA_VIGIA_TETO_CONVERSA_USD', TETO_CONVERSA_PADRAO_USD),
    tetoAjusteUsd: base.tetoExecucaoUsd,
    tetoDiaUsd: base.tetoDiaUsd,
    cotacaoDolar: base.cotacaoDolar,
    // O modo viaja com a chamada só para escolher o tempo limite: pergunta é curta, ajuste não.
    montarChamadaConversa: (params) => ({
      ...montarChamadaConversa({
        ...params,
        env,
        vigiaHome,
        repoDir: base.repoDir,
        simuladorDir: base.simuladorDir,
      }),
      modo: params.modo,
    }),
    executarClaude: (chamada, { signal, validar } = {}) => investigarImpl({
      chamada,
      signal,
      validar,
      timeoutMs: chamada.modo === 'ajuste' ? timeoutAjusteMs : TIMEOUT_PERGUNTA_MS,
    }),
    montarRetrato: ({ slug, periodoHoras }) => {
      const marcas = listarMarcas(base.git);
      return montarRetrato({
        supabase: base.supabase,
        slug,
        periodoHoras,
        agora: agora(),
        estado: carregarEstado(base.estadoArquivo),
        marcas,
        montarFichaFn: base.montarFicha
          ? ({ slug: alvo }) => base.montarFicha({ raiz: base.repoDir, slug: alvo, marcas })
          : null,
        repoDir: base.repoDir,
        segredos: base.segredos,
      });
    },
    resolverCommit: base.resolverCommit,
    calcularWorkflowsAfetados: base.calcularWorkflowsAfetados,
    // Worktree da conversa geral do dia, no que está no ar; a limpeza das conversas a remove.
    prepararWorktreeGeral: async () => {
      const worktree = path.join(worktreesDir, `geral-${diaLocal(agora())}`);
      if (!fsImpl.existsSync(worktree)) {
        adicionarWorktreeGeral(worktree);
        liberar(worktree);
      }
      return { worktree };
    },
    // Recria, no mesmo lugar, a pasta de uma conversa que um deploy apagou.
    garantirWorktree: async ({ tipo, worktree, branch }) => {
      if (fsImpl.existsSync(worktree)) return;
      if (tipo === 'geral') {
        adicionarWorktreeGeral(worktree);
        liberar(worktree);
        return;
      }
      adicionarWorktree(worktree, validarRefGit(branch, 'branch'));
      prepararWorktreeImpl({ repoDir: base.repoDir, worktreeDir: worktree, fsImpl });
      liberar(worktree);
    },
  };
}

async function executarCli(env = process.env, opcoes = {}) {
  const fsImpl = opcoes.fsImpl || fs;
  const aoLog = typeof opcoes.aoLog === 'function' ? opcoes.aoLog : (msg) => console.warn(msg);
  const { repoDir } = resolverCaminhos(env);

  if (!fsImpl.existsSync(path.join(repoDir, '.git'))) {
    aoLog(`[vigia] repositório git ausente em ${repoDir}; rodada pulada.`);
    return { ...RODADA_PULADA };
  }

  const deps = montarDependencias(env, { ...opcoes, fsImpl, aoLog });
  return executarChecagem(deps);
}

if (require.main === module) {
  executarCli()
    .then((resumo) => {
      console.log(JSON.stringify(resumo));
    })
    .catch((erro) => {
      const segredos = coletarSegredos(process.env);
      const mensagem = erro instanceof Error ? erro.message : String(erro);
      console.error(ocultarSegredos(mensagem, segredos));
      process.exitCode = 1;
    });
}

module.exports = {
  criarExecutorGit,
  criarEstadoComTrava,
  montarDependencias,
  montarDependenciasConversa,
  executarCli,
  compararWorkflowsBuild,
  lerMapaWorkflowsGerados,
  criarCalculadorWorkflowsAfetados,
};
