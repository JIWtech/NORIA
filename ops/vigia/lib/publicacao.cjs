'use strict';
// Orquestração determinística de publicação no n8n, marcas no-ar/<id>, registro e integração em dev.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const {
  normalize,
  equal,
  digest,
  prepararPatch,
} = require('../../../scripts/lib/publicacao_n8n.cjs');
const { serializarGit } = require('./trava_git.cjs');
const { prepararWorktree: prepararWorktreePadrao } = require('./worktree.cjs');
const { lerUsuarioIsolado, comandoIsolado, ambienteDeBuild } = require('./usuario_isolado.cjs');
const { problemasNoDiff } = require('./commit_vigia.cjs');

const REGEX_ID_WORKFLOW = /--([^/\\]+)\.json$/;
const REGEX_SEGREDO_INLINE = /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Za-z0-9_]*)\s*([:=])\s*([^\s,'";)]+)/gi;
const REGEX_BEARER = /\b(Bearer)\s+([^\s,'";)]+)/gi;
const REGEX_CONFLITO_GIT = /conflict|conflito|automatic merge failed|merge failed/i;

// Publica o commit relatado ao grupo; o branch só vale para correções gravadas antes do commit fixo.
function refDaCorrecao(correcao) {
  return correcao.commit || correcao.branch;
}

const CABECALHO_REGISTRO = [
  '# Publicações do Vigia',
  '',
  '| Data (UTC) | Código | Tenant | Workflows | Antes | Depois | Aprovador | Rollback |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
].join('\n');

// Usa helper compartilhado de R1-C quando disponível, mantendo fallback seguro.
function carregarOcultarSegredos() {
  try {
    const mod = require('./sanitizar.cjs');
    if (typeof mod?.ocultarSegredos === 'function') return mod.ocultarSegredos;
  } catch {
    // Fallback local quando sanitizar.cjs ainda não está presente.
  }
  return function ocultarSegredosLocal(texto, segredos = []) {
    let saida = String(texto ?? '');
    const lista = Array.from(segredos)
      .filter((s) => typeof s === 'string' && s.trim().length > 0)
      .sort((a, b) => b.length - a.length);
    for (const segredo of lista) {
      saida = saida.split(segredo).join('[OCULTO]');
    }
    saida = saida.replace(REGEX_SEGREDO_INLINE, '$1$2[OCULTO]');
    saida = saida.replace(REGEX_BEARER, '$1 [OCULTO]');
    return saida;
  };
}

const ocultarSegredos = carregarOcultarSegredos();

function carregarGravarMarcaPadrao() {
  try {
    const mod = require('./marcas.cjs');
    if (typeof mod?.gravarMarca === 'function') return mod.gravarMarca;
  } catch {
    // Fallback direto via git tag quando marcas.cjs ainda não está presente.
  }
  return function gravarMarcaLocal(git, workflowId, commit) {
    return git(['tag', '-f', `no-ar/${workflowId}`, commit]);
  };
}

function extrairIdWorkflowDoArquivo(nomeArquivo) {
  if (typeof nomeArquivo !== 'string') return null;
  const correspondencia = REGEX_ID_WORKFLOW.exec(nomeArquivo);
  return correspondencia ? correspondencia[1] : null;
}

function normalizarWorkflowParaDiff(workflow) {
  if (!workflow || typeof workflow !== 'object') return workflow;
  const nodes = Array.isArray(workflow.nodes)
    ? workflow.nodes.map((node) => {
        if (!node || typeof node !== 'object' || typeof node.parameters?.jsCode !== 'string') {
          return node;
        }
        return {
          ...node,
          parameters: {
            ...node.parameters,
            jsCode: normalize(node.parameters.jsCode),
          },
        };
      })
    : workflow.nodes;
  return { ...workflow, nodes };
}

// Compara dois mapas { [workflowId]: workflow } e retorna os IDs com diferença.
function calcularWorkflowsAlterados(buildsBase, buildsLocal) {
  const base = buildsBase && typeof buildsBase === 'object' ? buildsBase : {};
  const local = buildsLocal && typeof buildsLocal === 'object' ? buildsLocal : {};
  const todosIds = Array.from(new Set([...Object.keys(base), ...Object.keys(local)])).sort();

  const alterados = [];
  for (const id of todosIds) {
    const wfBase = base[id];
    const wfLocal = local[id];
    if (!wfBase || !wfLocal) {
      alterados.push(id);
      continue;
    }
    if (!equal(normalizarWorkflowParaDiff(wfBase), normalizarWorkflowParaDiff(wfLocal))) {
      alterados.push(id);
    }
  }
  return alterados;
}

// Garante que o diff só contenha workflows autorizados na correção e não esteja vazio.
function verificarEscopoWorkflows({ alterados = [], permitidos = [] } = {}) {
  const conjuntoPermitidos = new Set(permitidos);
  const conjuntoAlterados = new Set(alterados);

  const extras = alterados.filter((id) => !conjuntoPermitidos.has(id));
  const ausentes = permitidos.filter((id) => !conjuntoAlterados.has(id));

  if (alterados.length === 0) {
    return { ok: false, motivo: 'diff_vazio', extras: [], ausentes };
  }
  if (extras.length > 0) {
    return { ok: false, motivo: 'workflows_fora_do_escopo', extras, ausentes };
  }
  return { ok: true, extras: [], ausentes };
}

function escaparCelulaMarkdown(valor) {
  return String(valor ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function formatarLinhaRegistroPublicacao({
  dataUtc,
  codigo,
  tenant,
  workflows,
  antes,
  depois,
  aprovador,
  rollback,
}) {
  const listaWorkflows = Array.isArray(workflows) ? workflows.join(', ') : String(workflows || '');
  const colunas = [
    dataUtc,
    codigo,
    tenant,
    listaWorkflows,
    antes,
    depois,
    aprovador,
    rollback,
  ].map(escaparCelulaMarkdown);

  return `| ${colunas.join(' | ')} |`;
}

function formatarMapaVersoes(mapa) {
  return Object.entries(mapa)
    .map(([id, versao]) => `${id}:${versao || '?'}`)
    .join(', ');
}

function verificarWorkflowAplicado({ before, after, body, workflowId }) {
  if (!after || !after.active || after.versionId !== after.activeVersionId) {
    throw new Error('ACTIVE_VERSION_MISMATCH: ' + workflowId);
  }
  if (!equal(after.connections, before.connections) || !equal(after.settings, before.settings)) {
    throw new Error('CONFIGURATION_CHANGED: ' + workflowId);
  }
  const ativos = after.activeVersion?.nodes || after.nodes || [];
  for (const node of body.nodes) {
    const atual = ativos.find((item) => item.id === node.id);
    if (
      !atual ||
      !equal(
        { ...atual, parameters: { ...atual.parameters, jsCode: normalize(atual.parameters?.jsCode) } },
        { ...node, parameters: { ...node.parameters, jsCode: normalize(node.parameters?.jsCode) } }
      )
    ) {
      throw new Error('ACTIVE_NODE_MISMATCH: ' + node.name);
    }
  }
}

// Novo check pós-apply: confirma que o live no n8n está ativo e idêntico ao código local.
function verificarPosApply({ local, live, workflowId }) {
  if (!live || !live.active || !live.versionId || live.versionId !== live.activeVersionId) {
    throw new Error('POST_CHECK_VERSION_GUARD: ' + workflowId);
  }
  const nodesLive = live.activeVersion?.nodes || live.nodes || [];
  if (!Array.isArray(local.nodes) || nodesLive.length !== local.nodes.length) {
    throw new Error('POST_CHECK_NODE_COUNT: ' + workflowId);
  }
  for (const node of local.nodes) {
    const liveNode = nodesLive.find((item) => item.id === node.id);
    if (!liveNode || liveNode.name !== node.name || liveNode.type !== node.type) {
      throw new Error('POST_CHECK_NODE_MISMATCH: ' + node.id);
    }
    if (typeof node.parameters?.jsCode === 'string') {
      if (digest(liveNode.parameters?.jsCode) !== digest(node.parameters.jsCode)) {
        throw new Error('POST_CHECK_CODE_MISMATCH: ' + node.name);
      }
    }
  }
}

function criarClienteN8nPublicacao({
  baseUrl,
  chave,
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
} = {}) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw new Error('N8N_BASE_URL ausente para publicação');
  }
  if (typeof chave !== 'string' || !chave.trim()) {
    throw new Error('N8N_API_KEY ausente para publicação');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl inválido para cliente n8n');
  }

  const baseLimpa = baseUrl.trim().replace(/\/+$/, '');
  const segredos = [chave.trim()];

  async function requisitar(metodo, endpoint, body) {
    const url = `${baseLimpa}/api/v1${endpoint}`;
    let resposta;
    try {
      resposta = await fetchImpl(url, {
        method: metodo,
        headers: {
          'X-N8N-API-KEY': chave.trim(),
          'Content-Type': 'application/json',
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (erro) {
      const msg = ocultarSegredos(erro?.message || 'falha de rede', segredos);
      throw new Error(`Falha ao chamar n8n (${metodo} ${endpoint}): ${msg}`);
    }

    if (!resposta || !resposta.ok) {
      const status = resposta?.status ?? 'desconhecido';
      let trecho = '';
      try {
        trecho = typeof resposta?.text === 'function' ? (await resposta.text()).slice(0, 300) : '';
      } catch {
        trecho = '';
      }
      const detalheLimpo = ocultarSegredos(trecho, segredos);
      throw new Error(
        `n8n ${metodo} ${endpoint} HTTP ${status}${detalheLimpo ? `: ${detalheLimpo}` : ''}`
      );
    }

    return resposta.json();
  }

  return {
    obterWorkflow(id) {
      return requisitar('GET', `/workflows/${encodeURIComponent(id)}`);
    },
    atualizarWorkflow(id, body) {
      return requisitar('PUT', `/workflows/${encodeURIComponent(id)}`, body);
    },
    ativarWorkflow(id) {
      return requisitar('POST', `/workflows/${encodeURIComponent(id)}/activate`);
    },
  };
}

function rodarPadrao(comando, args = [], opcoes = {}) {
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
          const err = new Error(detalhe || `Comando falhou: ${comando}`);
          err.code = erro.code;
          err.stdout = stdout;
          err.stderr = stderr;
          reject(err);
          return;
        }
        resolve(stdout);
      }
    );
  });
}

// O gerador da branch roda em outro usuário: um link no lugar do JSON faria o vigia ler arquivo dele.
function exigirArquivoComum(fsImpl, caminho) {
  if (typeof fsImpl.lstatSync !== 'function') return;
  if (!fsImpl.lstatSync(caminho).isFile()) throw new Error(`workflow gerado não é arquivo comum: ${caminho}`);
}

// Validação de regressão: roda o código da branch, então vai para o usuário isolado e sem senhas.
function comandoDaValidacao(env, cwd, envBuild = {}) {
  return comandoIsolado(
    lerUsuarioIsolado(env),
    process.execPath,
    [path.join(cwd, 'scripts', 'validate_noria_release.cjs')],
    ambienteDeBuild(env, envBuild),
  );
}

function lerWorkflowsDoDiretorio(dirWorktree, fsImpl) {
  const pasta = path.join(dirWorktree, 'n8n', 'workflows');
  const entradas = fsImpl.readdirSync(pasta);
  const mapa = {};
  for (const nome of entradas) {
    const id = extrairIdWorkflowDoArquivo(nome);
    if (!id) continue;
    exigirArquivoComum(fsImpl, path.join(pasta, nome));
    const conteudo = fsImpl.readFileSync(path.join(pasta, nome), 'utf8');
    mapa[id] = JSON.parse(conteudo);
  }
  return mapa;
}

async function gerarBuildsPadrao({
  correcao,
  repoDir,
  rodar,
  fsImpl,
  env = process.env,
  prepararWorktreeImpl = prepararWorktreePadrao,
}) {
  const raizTemp = fsImpl.mkdtempSync(path.join(os.tmpdir(), 'noria-pub-'));
  const dirBase = path.join(raizTemp, 'base');
  const dirBranch = path.join(raizTemp, 'branch');
  let baseCriada = false;
  let branchCriada = false;

  async function limpar() {
    if (branchCriada) {
      try {
        await rodar('git', ['worktree', 'remove', '--force', dirBranch], { cwd: repoDir });
      } catch {
        // Melhor esforço na limpeza.
      }
    }
    if (baseCriada) {
      try {
        await rodar('git', ['worktree', 'remove', '--force', dirBase], { cwd: repoDir });
      } catch {
        // Melhor esforço na limpeza.
      }
    }
    try {
      fsImpl.rmSync(raizTemp, { recursive: true, force: true });
    } catch {
      // Melhor esforço na limpeza.
    }
  }

  const isolado = lerUsuarioIsolado(env);
  try {
    // A correção não pode mexer no gerador, na validação, no vigia nem trazer links ou submódulos.
    const problemas = problemasNoDiff(
      await rodar('git', ['diff', '--raw', '-z', '--no-renames', correcao.base, refDaCorrecao(correcao)], { cwd: repoDir }),
    );
    if (problemas.length > 0) throw new Error(`correção recusada: ${problemas.join('; ')}`);

    await rodar('git', ['worktree', 'add', '--detach', dirBase, correcao.base], { cwd: repoDir });
    baseCriada = true;
    await rodar('git', ['worktree', 'add', '--detach', dirBranch, refDaCorrecao(correcao)], { cwd: repoDir });
    branchCriada = true;

    // Worktree nova não tem os moldes n8n/workflows/*.json nem app/node_modules (ambos fora do git).
    const prepBase = prepararWorktreeImpl({ repoDir, worktreeDir: dirBase, fsImpl });
    const prepBranch = prepararWorktreeImpl({ repoDir, worktreeDir: dirBranch, fsImpl });
    const envBuild = { ...(prepBranch?.env || prepBase?.env || {}) };
    const ambiente = ambienteDeBuild(env, envBuild);

    // Base: código no ar, no vigia e sem senhas. Branch: código da correção, no usuário isolado.
    await rodar(process.execPath, [path.join(dirBase, 'scripts', 'build_noria_workflows.cjs')], {
      cwd: dirBase,
      env: ambiente,
    });
    if (isolado) {
      fsImpl.chmodSync(raizTemp, 0o750);
      await rodar('chmod', ['-R', 'g+rwX', dirBranch]);
    }
    const buildBranch = comandoIsolado(
      isolado, process.execPath, [path.join(dirBranch, 'scripts', 'build_noria_workflows.cjs')], ambiente,
    );
    await rodar(buildBranch.comando, buildBranch.args, { cwd: dirBranch, env: buildBranch.env });

    const base = lerWorkflowsDoDiretorio(dirBase, fsImpl);
    const local = lerWorkflowsDoDiretorio(dirBranch, fsImpl);
    const commitBranch = String(
      await rodar('git', ['rev-parse', refDaCorrecao(correcao)], { cwd: repoDir })
    ).trim();

    return { base, local, commitBranch, worktreeBranch: dirBranch, envBuild, limpar };
  } catch (erro) {
    await limpar();
    throw erro;
  }
}

async function salvarBackupPadrao({ backupDir, codigo, agora, itens, fsImpl }) {
  const carimbo = agora().toISOString().replace(/[:.]/g, '-');
  const pasta = path.join(backupDir, `${carimbo}-${codigo}`);
  fsImpl.mkdirSync(pasta, { recursive: true });
  for (const item of itens) {
    fsImpl.writeFileSync(
      path.join(pasta, `${item.workflowId}.json`),
      JSON.stringify(item.before),
      { mode: 0o600 }
    );
  }
  return pasta;
}

// Escreve a linha no registro e commita no diretório dado (a worktree de integração, nunca o clone compartilhado).
async function registrarPublicacaoPadrao({
  arquivoRegistro,
  repoDir,
  linha,
  codigo,
  fsImpl,
  rodar,
}) {
  const caminhoAbsoluto = path.resolve(repoDir, arquivoRegistro);
  fsImpl.mkdirSync(path.dirname(caminhoAbsoluto), { recursive: true });

  const jaExiste = fsImpl.existsSync(caminhoAbsoluto);
  const conteudoAtual = jaExiste ? fsImpl.readFileSync(caminhoAbsoluto, 'utf8') : '';
  const prefixo = conteudoAtual.trim().length > 0
    ? `${conteudoAtual.replace(/\s*$/, '')}\n`
    : `${CABECALHO_REGISTRO}\n`;

  fsImpl.writeFileSync(caminhoAbsoluto, `${prefixo}${linha}\n`, 'utf8');
  await rodar('git', ['add', arquivoRegistro], { cwd: repoDir });
  await rodar('git', ['commit', '-m', `docs(vigia): registrar publicacao ${codigo}`], {
    cwd: repoDir,
  });
}

function erroComEtapa(erro, etapa) {
  const comEtapa = erro instanceof Error ? erro : new Error(String(erro));
  if (!comEtapa.etapa) comEtapa.etapa = etapa;
  return comEtapa;
}

// Integra a correção no dev a partir do origin/dev recém-buscado, numa worktree temporária:
// registro da publicação -> merge do branch -> push. O clone compartilhado nunca troca de branch.
// Com conflito, o merge é abortado e só o registro sobe (a equipe resolve o merge à mão).
async function integrarNoDevPadrao({
  repoDir,
  correcao,
  linha,
  arquivoRegistro,
  remote,
  branchDev,
  rodar,
  fsImpl,
  registrar,
}) {
  const raiz = fsImpl.mkdtempSync(path.join(os.tmpdir(), 'noria-integracao-'));
  const dir = path.join(raiz, 'dev');
  const destino = `HEAD:refs/heads/${branchDev}`;
  let criada = false;
  try {
    try {
      await rodar('git', ['fetch', remote, branchDev], { cwd: repoDir });
      await rodar('git', ['worktree', 'add', '--detach', dir, `${remote}/${branchDev}`], { cwd: repoDir });
      criada = true;
    } catch (erro) {
      throw erroComEtapa(erro, 'integracao');
    }

    try {
      await registrar({ arquivoRegistro, repoDir: dir, linha, codigo: correcao.codigo, fsImpl, rodar });
    } catch (erro) {
      throw erroComEtapa(erro, 'registro');
    }

    let conflito = null;
    try {
      await rodar(
        'git',
        ['merge', '--no-ff', refDaCorrecao(correcao), '-m', `merge(vigia): publicar correcao ${correcao.codigo}`],
        { cwd: dir }
      );
    } catch (erro) {
      try {
        await rodar('git', ['merge', '--abort'], { cwd: dir });
      } catch {
        // Sem merge ativo para abortar.
      }
      conflito = erro;
    }

    try {
      await rodar('git', ['push', remote, destino], { cwd: dir });
    } catch (erro) {
      throw erroComEtapa(erro, 'push');
    }
    return { conflito };
  } finally {
    if (criada) {
      try {
        await rodar('git', ['worktree', 'remove', '--force', dir], { cwd: repoDir });
      } catch {
        // Melhor esforço na limpeza.
      }
    }
    try {
      fsImpl.rmSync(raiz, { recursive: true, force: true });
    } catch {
      // Melhor esforço na limpeza.
    }
  }
}

// No registro commitado, o aprovador aparece só com os 4 últimos dígitos.
function mascararAprovador(aprovador) {
  const digitos = String(aprovador ?? '').replace(/\D/g, '');
  if (digitos.length >= 4) return `***${digitos.slice(-4)}`;
  return 'autorizado';
}

function coletarSegredosEnv(env) {
  if (!env || typeof env !== 'object') return [];
  const lista = [];
  for (const [chave, valor] of Object.entries(env)) {
    if (/(?:KEY|TOKEN|SECRET|PASSWORD)/i.test(chave) && typeof valor === 'string' && valor.trim()) {
      lista.push(valor.trim());
    }
  }
  return lista;
}

function limparErro(erro, segredos) {
  return ocultarSegredos(erro?.message || String(erro || 'erro desconhecido'), segredos);
}

// Executa o pipeline completo de publicação separando publicado (n8n) de integrado (dev/push).
async function publicarCorrecao(correcao, deps = {}) {
  const env = deps.env ?? process.env;
  const segredos = coletarSegredosEnv(env);
  const agora = typeof deps.agora === 'function' ? deps.agora : () => new Date();
  const repoDir = deps.repoDir || process.cwd();
  const backupDir = deps.backupDir || path.join(repoDir, '.local', 'deploy_backups');
  const arquivoRegistro = deps.arquivoRegistro || path.join('docs', 'operations', 'vigia_publicacoes.md');
  const branchDev = deps.branchDev || 'dev';
  const remote = deps.remote || 'origin';
  const fsImpl = deps.fsImpl || fs;
  const rodarBase = deps.rodar || rodarPadrao;
  // Todo comando recebe o env explicitamente e todo git passa pela trava compartilhada com o vigia.
  const rodar = serializarGit(
    (comando, args, opcoes = {}) => rodarBase(comando, args, { env, ...opcoes }),
    deps.travaGitArquivo
  );
  const git = deps.git || ((args) => rodar('git', args, { cwd: repoDir }));
  const gravarMarcaFn = deps.gravarMarca || carregarGravarMarcaPadrao();
  const aprovador = mascararAprovador(deps.aprovador || correcao?.aprovadaPor);

  if (
    !correcao ||
    typeof correcao !== 'object' ||
    !correcao.codigo ||
    !correcao.branch ||
    !correcao.base ||
    !Array.isArray(correcao.workflows) ||
    correcao.workflows.length === 0
  ) {
    return {
      ok: false,
      publicado: false,
      integrado: false,
      etapa: 'entrada',
      detalhe: 'Correção incompleta para publicação',
    };
  }

  let n8n = deps.n8n;
  if (!n8n) {
    try {
      n8n = criarClienteN8nPublicacao({
        baseUrl: env.N8N_BASE_URL,
        chave: env.N8N_API_KEY,
        fetchImpl: deps.fetchImpl,
      });
    } catch (erro) {
      return {
        ok: false,
        publicado: false,
        integrado: false,
        etapa: 'configuracao',
        detalhe: limparErro(erro, segredos),
      };
    }
  }

  let builds;
  try {
    // 1. Build da marca base e do branch da correção.
    try {
      builds = deps.gerarBuilds
        ? await deps.gerarBuilds({ correcao, repoDir, rodar, fsImpl, env })
        : await gerarBuildsPadrao({ correcao, repoDir, rodar, fsImpl, env, prepararWorktreeImpl: deps.prepararWorktree });
    } catch (erro) {
      return {
        ok: false,
        publicado: false,
        integrado: false,
        etapa: 'build',
        detalhe: limparErro(erro, segredos),
      };
    }

    // 2. Check determinístico de escopo + guardas de prepararPatch contra o n8n ao vivo.
    const alterados = calcularWorkflowsAlterados(builds.base, builds.local);
    const escopo = verificarEscopoWorkflows({
      alterados,
      permitidos: correcao.workflows,
    });
    if (!escopo.ok) {
      const detalhe =
        escopo.motivo === 'workflows_fora_do_escopo'
          ? `Workflows fora do escopo da correção: ${escopo.extras.join(', ')}`
          : 'Nenhuma alteração de workflow encontrada entre a marca base e o branch';
      return {
        ok: false,
        publicado: false,
        integrado: false,
        etapa: 'check',
        motivo: escopo.motivo,
        extras: escopo.extras,
        detalhe,
      };
    }

    const preparados = [];
    try {
      for (const workflowId of alterados) {
        const live = await n8n.obterWorkflow(workflowId);
        const { changes, body } = prepararPatch({
          base: builds.base[workflowId],
          local: builds.local[workflowId],
          live,
          workflowId,
        });
        preparados.push({
          workflowId,
          before: live,
          local: builds.local[workflowId],
          changes,
          body,
        });
      }
    } catch (erro) {
      return {
        ok: false,
        publicado: false,
        integrado: false,
        etapa: 'check',
        detalhe: limparErro(erro, segredos),
      };
    }

    // 3. Validação obrigatória de regressão antes de backup/apply.
    try {
      const cwdValidacao = builds.worktreeBranch || repoDir;
      // MAGIA_TEST_MODULES aponta para o app/node_modules do clone (a worktree não tem o seu).
      const validacao = comandoDaValidacao(env, cwdValidacao, builds.envBuild || {});
      if (deps.validarRelease) {
        await deps.validarRelease({ cwd: cwdValidacao, rodar, env: validacao.env });
      } else {
        await rodar(validacao.comando, validacao.args, {
          cwd: cwdValidacao, env: validacao.env, timeoutMs: 15 * 60 * 1000,
        });
      }
    } catch (erro) {
      return {
        ok: false,
        publicado: false,
        integrado: false,
        etapa: 'validacao',
        detalhe: limparErro(erro, segredos),
      };
    }

    // 4. Backup dos workflows live antes de qualquer escrita no n8n.
    let pastaBackup;
    try {
      pastaBackup = deps.salvarBackup
        ? await deps.salvarBackup({ backupDir, codigo: correcao.codigo, agora, itens: preparados, fsImpl })
        : await salvarBackupPadrao({ backupDir, codigo: correcao.codigo, agora, itens: preparados, fsImpl });
    } catch (erro) {
      return {
        ok: false,
        publicado: false,
        integrado: false,
        etapa: 'backup',
        detalhe: limparErro(erro, segredos),
      };
    }

    // 5. Apply no n8n com guarda contra edição concorrente e ativação se necessária.
    // Um workflow conta como aplicado assim que o PUT volta: dali em diante produção já mudou.
    const recibos = [];
    const versoesAntes = {};
    const versoesDepois = {};
    const aplicados = [];
    const resumoPublicado = () => {
      const antes = formatarMapaVersoes(versoesAntes);
      return {
        publicado: aplicados.length > 0,
        antes,
        depois: formatarMapaVersoes(versoesDepois),
        versoesAntes,
        versoesDepois,
        rollback: `Reativar versão anterior no n8n (${antes}) ou restaurar backup em ${pastaBackup}`,
        recibos,
        workflowsPublicados: [...aplicados],
      };
    };
    try {
      for (const { workflowId, before, body, changes } of preparados) {
        const fresh = await n8n.obterWorkflow(workflowId);
        if (fresh.versionId !== before.versionId || fresh.activeVersionId !== before.activeVersionId) {
          throw new Error('CONCURRENT_EDIT: ' + workflowId);
        }
        versoesAntes[workflowId] = before.versionId;
        await n8n.atualizarWorkflow(workflowId, body);
        aplicados.push(workflowId);
        let after = await n8n.obterWorkflow(workflowId);
        versoesDepois[workflowId] = after.versionId;
        if (after.activeVersionId !== after.versionId) {
          await n8n.ativarWorkflow(workflowId);
          after = await n8n.obterWorkflow(workflowId);
          versoesDepois[workflowId] = after.versionId;
        }
        verificarWorkflowAplicado({ before, after, body, workflowId });
        recibos.push({
          id: workflowId,
          previousVersion: before.versionId,
          version: after.versionId,
          activeVersion: after.activeVersionId,
          backup: pastaBackup,
          nodes: changes.map(({ code, ...rest }) => rest),
        });
      }
    } catch (erro) {
      // Antes do primeiro PUT, nada mudou: só as versões dos aplicados entram no resultado.
      if (aplicados.length === 0) {
        return { ok: false, publicado: false, integrado: false, etapa: 'apply', detalhe: limparErro(erro, segredos) };
      }
      for (const id of Object.keys(versoesAntes)) {
        if (!aplicados.includes(id)) delete versoesAntes[id];
      }
      return { ...resumoPublicado(), ok: false, integrado: false, etapa: 'apply', detalhe: limparErro(erro, segredos) };
    }

    // 6. Novo check pós-apply confirmando estado live coerente com o local.
    try {
      for (const { workflowId, local } of preparados) {
        const livePos = await n8n.obterWorkflow(workflowId);
        verificarPosApply({ local, live: livePos, workflowId });
      }
    } catch (erro) {
      return { ...resumoPublicado(), ok: false, integrado: false, etapa: 'check_pos_apply', detalhe: limparErro(erro, segredos) };
    }

    // A partir daqui o n8n foi publicado e verificado.
    const baseResultadoPublicado = resumoPublicado();
    const { antes, depois, rollback } = baseResultadoPublicado;

    // 7. Atualiza as marcas no-ar/<workflowId> apontando para o commit publicado.
    const commitMarca = builds.commitBranch || refDaCorrecao(correcao);
    try {
      for (const workflowId of alterados) {
        await gravarMarcaFn(git, workflowId, commitMarca);
      }
    } catch (erro) {
      return {
        ...baseResultadoPublicado,
        ok: false,
        integrado: false,
        etapa: 'marca',
        detalhe: limparErro(erro, segredos),
      };
    }

    // 8. Linha do registro em docs/operations/vigia_publicacoes.md (commitada na integração).
    const linhaRegistro = formatarLinhaRegistroPublicacao({
      dataUtc: agora().toISOString(),
      codigo: correcao.codigo,
      tenant: correcao.tenant || 'infraestrutura',
      workflows: alterados,
      antes,
      depois,
      aprovador,
      rollback,
    });

    // 9. Registro + merge + push do dev numa worktree tirada do origin/dev recém-buscado.
    let integracao;
    try {
      const integrar = deps.integrarNoDev || integrarNoDevPadrao;
      integracao = await integrar({
        repoDir,
        correcao,
        linha: linhaRegistro,
        arquivoRegistro,
        remote,
        branchDev,
        rodar,
        fsImpl,
        registrar: deps.registrarPublicacao || registrarPublicacaoPadrao,
      });
    } catch (erro) {
      return {
        ...baseResultadoPublicado,
        ok: false,
        integrado: false,
        etapa: erro?.etapa || 'integracao',
        detalhe: limparErro(erro, segredos),
      };
    }

    // 10. Marcas no-ar/<workflowId>: produção mudou, então sobem mesmo se o merge no dev deu conflito.
    try {
      const refsTags = alterados.map((id) => `refs/tags/no-ar/${id}`);
      await rodar('git', ['push', remote, '--force', ...refsTags], { cwd: repoDir });
    } catch (erro) {
      return {
        ...baseResultadoPublicado,
        ok: false,
        integrado: false,
        etapa: 'push',
        detalhe: limparErro(erro, segredos),
      };
    }

    if (integracao?.conflito) {
      const detalhe = limparErro(integracao.conflito, segredos);
      return {
        ...baseResultadoPublicado,
        ok: false,
        integrado: false,
        etapa: REGEX_CONFLITO_GIT.test(detalhe) || integracao.conflito?.conflito === true ? 'conflito_dev' : 'merge_dev',
        detalhe,
      };
    }

    return {
      ...baseResultadoPublicado,
      ok: true,
      integrado: true,
    };
  } finally {
    if (typeof builds?.limpar === 'function') {
      await builds.limpar();
    }
  }
}

module.exports = {
  CABECALHO_REGISTRO,
  ocultarSegredos,
  extrairIdWorkflowDoArquivo,
  calcularWorkflowsAlterados,
  verificarEscopoWorkflows,
  formatarLinhaRegistroPublicacao,
  verificarWorkflowAplicado,
  verificarPosApply,
  criarClienteN8nPublicacao,
  integrarNoDevPadrao,
  registrarPublicacaoPadrao,
  mascararAprovador,
  rodarPadrao,
  publicarCorrecao,
  gerarBuildsPadrao,
  lerWorkflowsDoDiretorio,
  comandoDaValidacao,
};
