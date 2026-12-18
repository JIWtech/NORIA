'use strict';
// Orquestração de uma checagem do vigia (Tarefa 7 + decisões R1 e R2-A).

const fs = require('node:fs');
const path = require('node:path');
const { adquirirTrava: adquirirTravaPadrao } = require('./trava.cjs');
const marcasPadrao = require('./marcas.cjs');
const fichaTenantPadrao = require('./ficha_tenant.cjs');
const { ocultarSegredos, coletarSegredos } = require('./sanitizar.cjs');
const { criarLimitesClaude } = require('./limites_claude.cjs');
const episodios = require('./episodios.cjs');
const {
  deveCriarCorrecao, nomeDoAlvo, calcularTeto, analisarCaso, registrarFalha, concluirCaso,
} = require('./caso.cjs');

const INTERVALO_PADRAO_MS = 45 * 60 * 1000;
const MAX_INVESTIGACOES_PADRAO = 2;
const TETO_EXECUCAO_PADRAO_USD = 5;
const TETO_DIA_PADRAO_USD = 20;
const RAIZ_REPO_PADRAO = path.resolve(__dirname, '..', '..', '..');
// Nada foi olhado: o serviço conta como falha, e várias seguidas avisam o grupo.
const RODADA_PULADA = Object.freeze({ investigados: 0, novos: 0, avisos: 0, pulada: true });

// Gera nome do branch de investigação no formato vigia/<AAAAMMDD-HHmm>-<n> em UTC.
function gerarNomeBranch(data, sequencia) {
  const instante = data instanceof Date ? data : new Date(data);
  if (Number.isNaN(instante.getTime())) {
    throw new Error('data inválida para gerar nome de branch');
  }
  const ano = String(instante.getUTCFullYear()).padStart(4, '0');
  const mes = String(instante.getUTCMonth() + 1).padStart(2, '0');
  const dia = String(instante.getUTCDate()).padStart(2, '0');
  const hora = String(instante.getUTCHours()).padStart(2, '0');
  const minuto = String(instante.getUTCMinutes()).padStart(2, '0');
  return `vigia/${ano}${mes}${dia}-${hora}${minuto}-${sequencia}`;
}

function extrairWorkflowId(item) {
  const wfDesatualizada = item.correcaoAntiga?.workflows?.[0];
  if (typeof wfDesatualizada === 'string' && wfDesatualizada.trim()) {
    return wfDesatualizada.trim();
  }

  const exemplos = Array.isArray(item.grupo?.exemplos) ? item.grupo.exemplos : [];
  for (const exemplo of exemplos) {
    const candidato = exemplo?.workflowId || exemplo?.detalhe?.workflowId;
    if (typeof candidato === 'string' && candidato.trim()) {
      return candidato.trim();
    }
  }

  if (typeof item.assinatura === 'string' && item.assinatura.startsWith('n8n:')) {
    const partes = item.assinatura.split(':');
    if (partes[1] && partes[1].trim()) return partes[1].trim();
  }

  return null;
}

function chaveFila(tenant, assinatura) {
  const chaveTenant = tenant === null || tenant === undefined ? '\x01null' : String(tenant);
  return `${chaveTenant}\0${assinatura}`;
}

function parsearTimestampCommit(bruto) {
  if (bruto instanceof Date) {
    return Number.isNaN(bruto.getTime()) ? null : bruto.getTime();
  }
  if (typeof bruto === 'number') {
    return Number.isFinite(bruto) ? bruto : null;
  }
  if (typeof bruto === 'string') {
    const limpo = bruto.trim();
    if (!limpo) return null;
    if (/^-?\d+$/.test(limpo)) {
      const segundos = Number(limpo);
      return Number.isFinite(segundos) ? segundos * 1000 : null;
    }
    const ms = Date.parse(limpo);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

function obterTimestampCommit(commit, { obterDataCommit, git }) {
  if (typeof obterDataCommit === 'function') {
    return parsearTimestampCommit(obterDataCommit(commit));
  }
  if (typeof git === 'function') {
    try {
      const saida = git(['show', '-s', '--format=%ct', commit]);
      return parsearTimestampCommit(saida);
    } catch {
      return null;
    }
  }
  return null;
}

// Escolhe o commit da marca no-ar/* mais recente por data do commit (nunca cai em HEAD).
function obterCommitMaisRecenteDasMarcas(marcasMapa, { obterDataCommit, git } = {}) {
  const commits = Array.from(
    new Set(
      Object.values(marcasMapa || {})
        .filter((valor) => typeof valor === 'string' && valor.trim() !== '')
        .map((valor) => valor.trim()),
    ),
  );
  if (commits.length === 0) return null;
  if (commits.length === 1) return commits[0];

  let melhorCommit = null;
  let melhorTempo = -Infinity;
  for (const commit of commits) {
    const tempo = obterTimestampCommit(commit, { obterDataCommit, git });
    if (tempo === null) continue;
    if (tempo > melhorTempo || (tempo === melhorTempo && melhorCommit && commit < melhorCommit)) {
      melhorTempo = tempo;
      melhorCommit = commit;
    }
  }
  return melhorCommit;
}

// Com workflowId usa no-ar/<workflowId>; sem workflowId usa a marca no-ar/* mais recente por data.
function resolverBaseDaMarca(item, marcasMapa, { lerMarca, git, obterDataCommit, workflowId }) {
  if (workflowId) {
    const chave = `${marcasPadrao.PREFIXO_MARCA}${workflowId}`;
    if (marcasMapa[chave]) return marcasMapa[chave];
    if (typeof lerMarca === 'function') {
      const lida = lerMarca(git, workflowId);
      if (lida) return lida;
    }
    return null;
  }

  return obterCommitMaisRecenteDasMarcas(marcasMapa, { obterDataCommit, git });
}

function calcularDesde(pontoControle, instanteColeta) {
  if (pontoControle) {
    const data = new Date(pontoControle);
    if (!Number.isNaN(data.getTime())) return data;
  }
  return new Date(instanteColeta.getTime() - INTERVALO_PADRAO_MS);
}

function calcularProximoPontoControle({ truncado, ateQuando, instanteColeta }) {
  if (truncado) {
    if (!ateQuando) return null;
    const marcaDagua = ateQuando instanceof Date ? ateQuando : new Date(ateQuando);
    return Number.isNaN(marcaDagua.getTime()) ? null : marcaDagua.toISOString();
  }
  return instanteColeta.toISOString();
}

function extrairPendentesDoEstado(est, estadoMod) {
  if (typeof estadoMod.listarAssinaturasPendentes === 'function') {
    return estadoMod.listarAssinaturasPendentes(est);
  }
  if (!est || !est.assinaturas || typeof est.assinaturas !== 'object') return [];
  return Object.values(est.assinaturas)
    .filter((reg) => reg && reg.vistaEm === null && typeof reg.assinatura === 'string')
    .map((reg) => ({
      ...reg,
      exemplos: Array.isArray(reg.exemplos) ? [...reg.exemplos] : [],
    }));
}

function montarGrupoDePendente(pendente, grupoColeta, instanteColeta) {
  const exemplosPersistidos = Array.isArray(pendente.exemplos) ? pendente.exemplos : [];
  const exemplosColeta = Array.isArray(grupoColeta?.exemplos) ? grupoColeta.exemplos : [];
  const exemplos = exemplosPersistidos.length > 0 ? exemplosPersistidos : exemplosColeta;
  const ultimoPersistido = pendente.ultimaEm ? new Date(pendente.ultimaEm) : null;
  const ultimoValido =
    ultimoPersistido && !Number.isNaN(ultimoPersistido.getTime()) ? ultimoPersistido : null;

  return {
    tenant: pendente.tenant ?? grupoColeta?.tenant ?? null,
    assinatura: pendente.assinatura,
    ocorrencias: Math.max(pendente.ocorrencias || 0, grupoColeta?.ocorrencias || 0, 1),
    exemplos,
    ultimo: grupoColeta?.ultimo || ultimoValido || instanteColeta,
  };
}

function montarFilaInvestigacao({
  desatualizadas,
  pendentesAnteriores = [],
  gruposNovos,
  todosGrupos,
  instanteColeta,
}) {
  const porChave = new Map();
  for (const grupo of todosGrupos) {
    if (grupo && typeof grupo.assinatura === 'string') {
      porChave.set(chaveFila(grupo.tenant ?? null, grupo.assinatura), grupo);
    }
  }

  const fila = [];
  const chavesNaFila = new Set();

  // 1. Correções desatualizadas têm prioridade para voltar com código novo.
  for (const correcaoAntiga of desatualizadas) {
    if (!correcaoAntiga || !correcaoAntiga.assinatura) continue;
    const tenant = correcaoAntiga.tenant ?? null;
    const chave = chaveFila(tenant, correcaoAntiga.assinatura);
    if (chavesNaFila.has(chave)) continue;

    const grupoAtual = porChave.get(chave) || {
      tenant,
      assinatura: correcaoAntiga.assinatura,
      ocorrencias: 1,
      exemplos: [],
      ultimo: instanteColeta,
    };

    chavesNaFila.add(chave);
    fila.push({
      tenant: tenant ?? grupoAtual.tenant ?? null,
      assinatura: correcaoAntiga.assinatura,
      grupo: grupoAtual,
      correcaoAntiga,
    });
  }

  // 2. Assinaturas pendentes (vistaEm === null) de rodadas anteriores entram antes das novas.
  for (const pendente of pendentesAnteriores) {
    if (!pendente || !pendente.assinatura) continue;
    const tenant = pendente.tenant ?? null;
    const chave = chaveFila(tenant, pendente.assinatura);
    if (chavesNaFila.has(chave)) continue;

    const grupoAtual = montarGrupoDePendente(pendente, porChave.get(chave), instanteColeta);
    chavesNaFila.add(chave);
    fila.push({
      tenant,
      assinatura: pendente.assinatura,
      grupo: grupoAtual,
      correcaoAntiga: null,
    });
  }

  // 3. Assinaturas novas descobertas nesta rodada.
  for (const grupo of gruposNovos) {
    if (!grupo || !grupo.assinatura) continue;
    const tenant = grupo.tenant ?? null;
    const chave = chaveFila(tenant, grupo.assinatura);
    if (chavesNaFila.has(chave)) continue;
    chavesNaFila.add(chave);
    fila.push({
      tenant,
      assinatura: grupo.assinatura,
      grupo,
      correcaoAntiga: null,
    });
  }

  return fila;
}

function resolverModulos(deps) {
  return {
    adquirirTrava: deps.trava?.adquirirTrava || deps.adquirirTrava || adquirirTravaPadrao,
    estado: deps.estado || require('./estado.cjs'),
    coleta: deps.coleta || require('./coleta.cjs'),
    relatorio: deps.relatorio || require('./relatorio.cjs'),
    marcas: deps.marcas || marcasPadrao,
  };
}

function validarDependencias(deps) {
  if (!deps || typeof deps !== 'object') {
    throw new Error('dependências obrigatórias para executarChecagem');
  }
  if (typeof deps.estadoArquivo !== 'string' || !deps.estadoArquivo.trim()) {
    throw new Error('estadoArquivo é obrigatório');
  }
  if (typeof deps.travaArquivo !== 'string' || !deps.travaArquivo.trim()) {
    throw new Error('travaArquivo é obrigatório');
  }
  if (!deps.whatsapp || typeof deps.whatsapp.enviarTexto !== 'function') {
    throw new Error('cliente whatsapp inválido');
  }
  if (typeof deps.grupoJid !== 'string' || !deps.grupoJid.trim()) {
    throw new Error('grupoJid é obrigatório');
  }
  if (typeof deps.investigador !== 'function') {
    throw new Error('investigador é obrigatório');
  }
  if (typeof deps.prepararWorktree !== 'function') {
    throw new Error('prepararWorktree é obrigatório');
  }
  if (typeof deps.prepararPacote !== 'function') {
    throw new Error('prepararPacote é obrigatório');
  }
  if (typeof deps.atualizarCopiaSimulador !== 'function') {
    throw new Error('atualizarCopiaSimulador é obrigatório');
  }
  if (typeof deps.calcularWorkflowsAfetados !== 'function') {
    throw new Error('calcularWorkflowsAfetados é obrigatório');
  }
  if (typeof deps.resolverCommit !== 'function') {
    throw new Error('resolverCommit é obrigatório');
  }
}

function lerMarcasDisponiveis(deps, marcasMod) {
  if (typeof deps.listarMarcas === 'function') {
    return deps.listarMarcas() || {};
  }
  if (deps.git) {
    return marcasMod.listarMarcas(deps.git) || {};
  }
  if (deps.marcas && typeof deps.marcas.listarMarcas === 'function') {
    return deps.marcas.listarMarcas(deps.git) || {};
  }
  return {};
}

// Encerra conversas que já não valem e libera as worktrees delas (inclusive as já encerradas).
async function limparConversas({ estadoArquivo, estadoMod, removerWorktree, agora = () => new Date(), aoLog = () => {} }) {
  const instante = agora();
  let pendentes = [];
  await estadoMod.atualizarEstado(estadoArquivo, (est) => {
    for (const conversa of estadoMod.listarConversasParaLimpar(est, instante)) {
      const ociosa = instante.getTime() - new Date(conversa.ultimaEm).getTime() >= 24 * 60 * 60 * 1000;
      estadoMod.encerrarConversa(est, { id: conversa.id, motivo: ociosa ? 'vencida' : 'concluida' });
    }
    pendentes = Object.values(est.conversas || {})
      .filter((c) => c && c.encerrada && c.worktree && c.worktreeRemovida !== true)
      .map((c) => ({ id: c.id, worktree: c.worktree }));
  });

  // git fora da trava do estado: remover worktree pode demorar.
  const removidas = [];
  for (const item of pendentes) {
    try {
      await removerWorktree(item.worktree);
      removidas.push(item.id);
    } catch (erro) {
      aoLog(`[vigia] aviso: worktree da conversa ${item.id} não removida: ${erro?.message || erro}`);
    }
  }

  if (removidas.length > 0) {
    await estadoMod.atualizarEstado(estadoArquivo, (est) => {
      for (const id of removidas) {
        if (est.conversas[id]) est.conversas[id].worktreeRemovida = true;
      }
    });
  }
  return removidas.length;
}

// O que as etapas da rodada compartilham. `nomesClientes` começa vazio e vem do cadastro.
function montarContexto({ deps, modulos, limites, fsImpl, aoLog, segredos, agora, tetoDiaUsd, tetoExecucaoUsd }) {
  const ctx = {
    deps,
    estado: modulos.estado,
    relatorio: modulos.relatorio,
    limites,
    margem: limites.margem || 1,
    tetoDiaUsd,
    tetoExecucaoUsd,
    fsImpl,
    aoLog,
    segredos,
    agora,
    nomesClientes: {},
    atualizar: async (fn) => modulos.estado.atualizarEstado(deps.estadoArquivo, fn),
  };
  ctx.avisar = (tipo, dados = {}) => deps.whatsapp.enviarTexto(
    deps.grupoJid,
    modulos.relatorio.formatarAviso(tipo, { ...dados, nomesClientes: ctx.nomesClientes, agora: agora() }),
  );
  return ctx;
}

async function reenviarPendentes(ctx) {
  if (typeof ctx.deps.whatsapp.reenviarPendentes !== 'function') return;
  try {
    await ctx.deps.whatsapp.reenviarPendentes();
  } catch (erro) {
    ctx.aoLog(`[vigia] aviso: reenvio de mensagens falhou: ${ocultarSegredos(erro?.message || String(erro), ctx.segredos)}`);
  }
}

// Guarda o nome dos clientes para a conversa e a publicação também falarem por nome.
async function guardarNomesClientes(ctx, nomes) {
  if (!nomes || Object.keys(nomes).length === 0) return;
  ctx.nomesClientes = nomes;
  await ctx.atualizar((est) => {
    est.nomesTenants = nomes;
  });
}

// Sem marca não dá para saber o que está no ar: avisa uma vez por dia e segue para o próximo caso.
// Workflow interno (sem cliente) sem marca não é um molde do gerador; a equipe não tem o que
// registrar, então o caso só fica no log, sem mensagem no grupo.
async function avisarSemMarca(ctx, { item, workflowId }) {
  ctx.aoLog(workflowId
    ? `[vigia] marca no-ar/${workflowId} não encontrada no repositório; caso ${item.assinatura} espera.`
    : `[vigia] nenhuma marca no-ar/* com data válida para o caso ${item.assinatura}.`);
  if (workflowId && !item.tenant) return 0;
  const chave = `sem_marca:${workflowId || 'geral'}`;
  const avisar = await ctx.atualizar((est) => episodios.podeAvisar(est, chave, ctx.agora()));
  if (!avisar) return 0;
  await ctx.avisar('sem_marca', { tenant: nomeDoAlvo(item) });
  return 1;
}

// Alinha as marcas com o que está no ar; devolve se a rodada pode investigar e quantos avisos saíram.
async function sincronizarMarcas(ctx) {
  const { deps } = ctx;
  if (typeof deps.sincronizar !== 'function') return { ok: true, avisos: 0 };

  const anterior = await ctx.atualizar((est) => est.sincronizacao || null);

  let resultado;
  try {
    resultado = await deps.sincronizar(anterior);
  } catch (erro) {
    const detalhe = ocultarSegredos(erro?.message || String(erro), ctx.segredos).replace(/\s+/g, ' ').slice(0, 300);
    ctx.aoLog(`[vigia] sincronização com o que está no ar falhou; rodada sem investigações: ${detalhe}`);
    const avisar = await ctx.atualizar((est) => episodios.podeAvisar(est, 'sincronizacao_falhou', ctx.agora()));
    if (avisar) await ctx.avisar('sincronizacao_falhou');
    return { ok: false, avisos: avisar ? 1 : 0 };
  }

  const ids = resultado.divergentes.map((d) => d.workflowId);
  const avisados = anterior?.avisados || [];
  const temNovo = ids.some((id) => !avisados.includes(id));
  if (temNovo) await ctx.avisar('fora_do_dev', { nomes: resultado.divergentes.map((d) => d.nome) });
  // Só depois do envio: se o WhatsApp falhar, o aviso volta na rodada seguinte.
  await ctx.atualizar((est) => {
    est.sincronizacao = { chave: resultado.chave, divergentes: resultado.divergentes, avisados: ids };
  });
  return { ok: true, avisos: temNovo ? 1 : 0 };
}

// Executa um ciclo completo de checagem do vigia respeitando trava, limites e tetos.
async function executarChecagem(deps) {
  validarDependencias(deps);
  const modulos = resolverModulos(deps);
  const fsImpl = deps.fsImpl || fs;
  const aoLog = typeof deps.aoLog === 'function' ? deps.aoLog : (msg) => console.warn(msg);
  const segredos = deps.segredos || (deps.env ? coletarSegredos(deps.env) : []);
  const agora = typeof deps.agora === 'function' ? deps.agora : () => new Date();
  const maxInvestigacoes = deps.maxInvestigacoes ?? MAX_INVESTIGACOES_PADRAO;
  const tetoExecucaoUsd = deps.tetoExecucaoUsd ?? TETO_EXECUCAO_PADRAO_USD;
  const tetoDiaUsd = deps.tetoDiaUsd ?? TETO_DIA_PADRAO_USD;
  // Pela CLI não há conversa: limites próprios bastam (o custo do dia já é conferido no estado).
  const limites = deps.limites || criarLimitesClaude({ maxProcessos: 1, tetoDiaUsd, lerCustoDoDia: () => 0 });

  // Sem repoDir/.git a rodada é pulada com log claro (ex.: clone ainda não feito no volume).
  if (typeof deps.repoDir === 'string' && deps.repoDir.trim() !== '') {
    const caminhoGit = path.join(deps.repoDir, '.git');
    if (!fsImpl.existsSync(caminhoGit)) {
      aoLog(`[vigia] repositório git ausente em ${deps.repoDir}; rodada pulada.`);
      return { ...RODADA_PULADA };
    }
  }

  const liberarTrava = modulos.adquirirTrava(deps.travaArquivo);
  if (!liberarTrava) {
    aoLog('[vigia] outra checagem segura a trava; rodada pulada.');
    return { ...RODADA_PULADA };
  }

  const ctx = montarContexto({
    deps, modulos, limites, fsImpl, aoLog, segredos, agora, tetoDiaUsd, tetoExecucaoUsd,
  });

  try {
    // 0. Entrega o que o WhatsApp recusou e libera worktrees de conversas vencidas ou concluídas;
    //    falha aqui não impede a rodada.
    await reenviarPendentes(ctx);
    if (typeof deps.removerWorktree === 'function') {
      try {
        await limparConversas({
          estadoArquivo: deps.estadoArquivo,
          estadoMod: modulos.estado,
          removerWorktree: deps.removerWorktree,
          agora,
          aoLog,
        });
      } catch (erroLimpeza) {
        aoLog(`[vigia] aviso: limpeza de conversas falhou: ${ocultarSegredos(erroLimpeza?.message || String(erroLimpeza), segredos)}`);
      }
    }

    // 1. Lê ponto de controle, correções desatualizadas e fila pendente (vistaEm === null).
    let pontoControleAtual = null;
    let desatualizadas = [];
    let pendentesAnteriores = [];
    await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
      pontoControleAtual = est.pontoControle || null;
      desatualizadas = (est.correcoes || [])
        .filter((c) => c && c.status === 'desatualizada')
        .map((c) => ({ ...c }));
      pendentesAnteriores = extrairPendentesDoEstado(est, modulos.estado);
    });

    // 2. Coleta e agrupa ocorrências desde o ponto de controle.
    const instanteColeta = agora();
    const desde = calcularDesde(pontoControleAtual, instanteColeta);
    const resultadoColeta = await modulos.coleta.coletarErros({
      supabase: deps.supabase,
      n8n: deps.n8n,
      desde,
    });
    const ocorrencias = Array.isArray(resultadoColeta?.ocorrencias)
      ? resultadoColeta.ocorrencias
      : [];
    const grupos = ocorrencias.length > 0 ? modulos.coleta.agruparPorAssinatura(ocorrencias) : [];
    await guardarNomesClientes(ctx, resultadoColeta?.nomes);

    // 3. Avalia assinaturas novas preservando exemplos, sem marcar vistaEm ainda.
    const gruposNovos = [];
    if (grupos.length > 0) {
      const chavesPendentesAnteriores = new Set(
        pendentesAnteriores.map((p) => chaveFila(p.tenant ?? null, p.assinatura)),
      );
      await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
        for (const grupo of grupos) {
          const avaliacao = modulos.estado.avaliarAssinatura(est, {
            tenant: grupo.tenant,
            assinatura: grupo.assinatura,
            ocorrencias: grupo.ocorrencias,
            exemplos: grupo.exemplos,
            ultimo: grupo.ultimo,
            agora: instanteColeta,
          });
          if (avaliacao && avaliacao.nova) {
            gruposNovos.push(grupo);
          }
        }
        desatualizadas = (est.correcoes || [])
          .filter((c) => c && c.status === 'desatualizada')
          .map((c) => ({ ...c }));

        // Atualiza os registros pendentes anteriores com ocorrências/exemplos somados sem mudar a prioridade.
        const atualizados = new Map(
          extrairPendentesDoEstado(est, modulos.estado).map((p) => [
            chaveFila(p.tenant ?? null, p.assinatura),
            p,
          ]),
        );
        pendentesAnteriores = pendentesAnteriores
          .map((p) => {
            const chave = chaveFila(p.tenant ?? null, p.assinatura);
            return chavesPendentesAnteriores.has(chave) ? atualizados.get(chave) || p : p;
          })
          .filter(Boolean);
      });
    }

    const fila = montarFilaInvestigacao({
      desatualizadas,
      pendentesAnteriores,
      gruposNovos,
      todosGrupos: grupos,
      instanteColeta,
    });

    let investigados = 0;
    const sincronia = await sincronizarMarcas(ctx);
    let avisos = sincronia.avisos;

    // Limite do Claude já avisado e ainda valendo: os casos esperam na fila, sem tentativa nem mensagem.
    const emPausa = await ctx.atualizar((est) => episodios.emPausa(est, agora()));
    if (emPausa && fila.length > 0) aoLog(`[vigia] limite do Claude ainda ativo; ${fila.length} caso(s) esperando.`);

    if (fila.length > 0 && sincronia.ok && !emPausa) {
      const marcasMapa = lerMarcasDisponiveis(deps, modulos.marcas);
      const semNenhumaMarca =
        Object.keys(marcasMapa).length === 0 && typeof deps.resolverBase !== 'function';

      if (semNenhumaMarca) {
        aoLog('[vigia] nenhuma marca no-ar/* encontrada; rodada sem investigações.');
        // Os casos ficam pendentes e voltam a cada rodada: o aviso sai no máximo uma vez a cada 24 h.
        let avisarAgora = false;
        await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
          const ultimo = Date.parse(est.avisoSemMarcasEm || '') || 0;
          // Com a sincronização ligada, o grupo já soube quais workflows estão fora do dev.
          if (typeof deps.sincronizar === 'function') return;
          if (instanteColeta.getTime() - ultimo >= 24 * 60 * 60 * 1000) {
            est.avisoSemMarcasEm = instanteColeta.toISOString();
            avisarAgora = true;
          }
        });
        if (avisarAgora) {
          await ctx.avisar('sem_marcas');
          avisos += 1;
        }
      } else {
        const montarFichaFn =
          typeof deps.montarFicha === 'function'
            ? deps.montarFicha
            : deps.montarFicha === null
              ? null
              : fichaTenantPadrao.montarFicha;

        // Caso sem marca não conta: os que têm base seguem na mesma rodada.
        let tentativas = 0;
        for (const item of fila) {
          if (tentativas >= maxInvestigacoes) break;

          // 4. Confere teto diário antes de iniciar cada investigação.
          const { tetoUsd, avisos: avisosTeto } = await calcularTeto(ctx);
          avisos += avisosTeto;
          if (tetoUsd === null) break;

          const workflowId =
            extrairWorkflowId(item) ||
            (item.tenant && typeof deps.workflowDoTenant === 'function' ? deps.workflowDoTenant(item.tenant) : null);
          const lerMarcaFn = deps.git || deps.marcas?.lerMarca ? modulos.marcas.lerMarca : null;
          const base =
            typeof deps.resolverBase === 'function'
              ? await deps.resolverBase(item, marcasMapa)
              : resolverBaseDaMarca(item, marcasMapa, {
                  lerMarca: lerMarcaFn,
                  git: deps.git,
                  obterDataCommit: deps.obterDataCommit,
                  workflowId,
                });

          // Nunca cai em HEAD: sem marca válida para a base, avisa e segue para o próximo caso.
          if (typeof base !== 'string' || !base.trim()) {
            avisos += await avisarSemMarca(ctx, { item, workflowId });
            continue;
          }

          // A reserva vale até o custo real entrar no estado; sem saldo agora, a próxima rodada tenta.
          const reserva = limites.reservar(tetoUsd);
          if (!reserva.ok) break;
          tentativas += 1;

          try {
            const analise = await analisarCaso(ctx, {
              item,
              base,
              branch: gerarNomeBranch(instanteColeta, tentativas),
              workflowId,
              marcasMapa,
              montarFichaFn,
              repoDir: deps.repoDir || RAIZ_REPO_PADRAO,
              tetoUsd,
            });

            // 5. Registra o desfecho: falha (com aviso só se houver novidade) ou relatório no grupo.
            if (analise.resultado?.ok !== true) {
              const falha = await registrarFalha(ctx, { item, analise });
              avisos += falha.avisos;
              if (falha.parar) break;
              continue;
            }
            avisos += await concluirCaso(ctx, { item, analise });
            investigados += 1;
          } finally {
            reserva.confirmar();
          }
        }
      }
    }

    // 6. Ponto de controle só avança no salvamento final da checagem.
    const proximoPonto = calcularProximoPontoControle({
      truncado: Boolean(resultadoColeta?.truncado),
      ateQuando: resultadoColeta?.ateQuando || null,
      instanteColeta,
    });
    if (proximoPonto) {
      await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
        est.pontoControle = proximoPonto;
      });
    }

    return {
      investigados,
      novos: gruposNovos.length,
      avisos,
    };
  } finally {
    liberarTrava();
  }
}

module.exports = {
  executarChecagem,
  limparConversas,
  gerarNomeBranch,
  deveCriarCorrecao,
  obterCommitMaisRecenteDasMarcas,
  RODADA_PULADA,
  INTERVALO_PADRAO_MS,
  MAX_INVESTIGACOES_PADRAO,
  TETO_EXECUCAO_PADRAO_USD,
  TETO_DIA_PADRAO_USD,
};
