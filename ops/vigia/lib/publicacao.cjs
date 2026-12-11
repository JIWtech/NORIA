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

const REGEX_ID_WORKFLOW = /--([^/\\]+)\.json$/;
const REGEX_SEGREDO_INLINE = /\b([A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Za-z0-9_]*)\s*([:=])\s*([^\s,'";)]+)/gi;
const REGEX_BEARER = /\b(Bearer)\s+([^\s,'";)]+)/gi;
const REGEX_CONFLITO_GIT = /conflict|conflito|automatic merge failed|merge failed/i;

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

function lerWorkflowsDoDiretorio(dirWorktree, fsImpl) {
  const pasta = path.join(dirWorktree, 'n8n', 'workflows');
  const entradas = fsImpl.readdirSync(pasta);
  const mapa = {};
  for (const nome of entradas) {
    const id = extrairIdWorkflowDoArquivo(nome);
    if (!id) continue;
    const conteudo = fsImpl.readFileSync(path.join(pasta, nome), 'utf8');
    mapa[id] = JSON.parse(conteudo);
  }
  return mapa;
}

async function gerarBuildsPadrao({ correcao, repoDir, rodar, fsImpl }) {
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

  try {
    await rodar('git', ['worktree', 'add', '--detach', dirBase, correcao.base], { cwd: repoDir });
    baseCriada = true;
    await rodar('git', ['worktree', 'add', '--detach', dirBranch, correcao.branch], { cwd: repoDir });
    branchCriada = true;

    await rodar(process.execPath, [path.join(dirBase, 'scripts', 'build_noria_workflows.cjs')], {
      cwd: dirBase,
    });
    await rodar(process.execPath, [path.join(dirBranch, 'scripts', 'build_noria_workflows.cjs')], {
      cwd: dirBranch,
    });

    const base = lerWorkflowsDoDiretorio(dirBase, fsImpl);
    const local = lerWorkflowsDoDiretorio(dirBranch, fsImpl);
    const commitBranch = String(
      await rodar('git', ['rev-parse', correcao.branch], { cwd: repoDir })
    ).trim();

    return { base, local, commitBranch, worktreeBranch: dirBranch, limpar };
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

async function registrarPublicacaoPadrao({
  arquivoRegistro,
  repoDir,
  branch,
  linha,
  codigo,
  fsImpl,
  rodar,
}) {
  await rodar('git', ['checkout', branch], { cwd: repoDir });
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
  const rodar = deps.rodar || rodarPadrao;
  const git = deps.git || ((args) => rodar('git', args, { cwd: repoDir }));
  const gravarMarcaFn = deps.gravarMarca || carregarGravarMarcaPadrao();
  const aprovador = deps.aprovador || correcao?.aprovadaPor || 'autorizado';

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
        ? await deps.gerarBuilds({ correcao, repoDir, rodar, fsImpl })
        : await gerarBuildsPadrao({ correcao, repoDir, rodar, fsImpl });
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
      if (deps.validarRelease) {
        await deps.validarRelease({ cwd: cwdValidacao, rodar });
      } else {
        await rodar(
          process.execPath,
          [path.join(cwdValidacao, 'scripts', 'validate_noria_release.cjs')],
          { cwd: cwdValidacao }
        );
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
    const recibos = [];
    const versoesAntes = {};
    const versoesDepois = {};
    try {
      for (const { workflowId, before, body, changes } of preparados) {
        const fresh = await n8n.obterWorkflow(workflowId);
        if (fresh.versionId !== before.versionId || fresh.activeVersionId !== before.activeVersionId) {
          throw new Error('CONCURRENT_EDIT: ' + workflowId);
        }
        await n8n.atualizarWorkflow(workflowId, body);
        let after = await n8n.obterWorkflow(workflowId);
        if (after.activeVersionId !== after.versionId) {
          await n8n.ativarWorkflow(workflowId);
          after = await n8n.obterWorkflow(workflowId);
        }
        verificarWorkflowAplicado({ before, after, body, workflowId });
        versoesAntes[workflowId] = before.versionId;
        versoesDepois[workflowId] = after.versionId;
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
      return {
        ok: false,
        publicado: false,
        integrado: false,
        etapa: 'apply',
        detalhe: limparErro(erro, segredos),
      };
    }

    // 6. Novo check pós-apply confirmando estado live coerente com o local.
    try {
      for (const { workflowId, local } of preparados) {
        const livePos = await n8n.obterWorkflow(workflowId);
        verificarPosApply({ local, live: livePos, workflowId });
      }
    } catch (erro) {
      return {
        ok: false,
        publicado: false,
        integrado: false,
        etapa: 'check_pos_apply',
        detalhe: limparErro(erro, segredos),
      };
    }

    // A partir daqui o n8n foi publicado e verificado.
    const antes = formatarMapaVersoes(versoesAntes);
    const depois = formatarMapaVersoes(versoesDepois);
    const rollback = `Reativar versão anterior no n8n (${antes}) ou restaurar backup em ${pastaBackup}`;
    const baseResultadoPublicado = {
      publicado: true,
      antes,
      depois,
      versoesAntes,
      versoesDepois,
      rollback,
      recibos,
      workflowsPublicados: alterados,
    };

    // 7. Atualiza as marcas no-ar/<workflowId> apontando para o commit publicado.
    const commitMarca = builds.commitBranch || correcao.branch;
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

    // 8. Registra a publicação em docs/operations/vigia_publicacoes.md num commit próprio.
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

    try {
      if (deps.registrarPublicacao) {
        await deps.registrarPublicacao({
          arquivoRegistro,
          repoDir,
          branch: correcao.branch,
          linha: linhaRegistro,
          codigo: correcao.codigo,
          fsImpl,
          rodar,
        });
      } else {
        await registrarPublicacaoPadrao({
          arquivoRegistro,
          repoDir,
          branch: correcao.branch,
          linha: linhaRegistro,
          codigo: correcao.codigo,
          fsImpl,
          rodar,
        });
      }
    } catch (erro) {
      return {
        ...baseResultadoPublicado,
        ok: false,
        integrado: false,
        etapa: 'registro',
        detalhe: limparErro(erro, segredos),
      };
    }

    // 9. Integra o branch em dev; conflito aborta o merge e avisa o grupo sem desfazer a publicação.
    try {
      await rodar('git', ['checkout', branchDev], { cwd: repoDir });
      await rodar(
        'git',
        ['merge', '--no-ff', correcao.branch, '-m', `merge(vigia): publicar correcao ${correcao.codigo}`],
        { cwd: repoDir }
      );
    } catch (erro) {
      try {
        await rodar('git', ['merge', '--abort'], { cwd: repoDir });
      } catch {
        // Ignora erro secundário se não havia merge ativo.
      }
      const detalhe = limparErro(erro, segredos);
      const ehConflito = erro?.conflito === true || REGEX_CONFLITO_GIT.test(detalhe);
      return {
        ...baseResultadoPublicado,
        ok: false,
        integrado: false,
        etapa: ehConflito ? 'conflito_dev' : 'merge_dev',
        detalhe,
      };
    }

    // 10. Push de dev e das tags no-ar/<workflowId> atualizadas.
    try {
      await rodar('git', ['push', remote, branchDev], { cwd: repoDir });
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
  publicarCorrecao,
};
