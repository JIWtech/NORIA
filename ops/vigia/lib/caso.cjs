'use strict';
// Um caso da rodada, do começo ao fim: teto, preparo, análise do Claude, desfecho no estado e aviso ao grupo.
// `ctx` vem da checagem: { deps, estado, relatorio, limites, margem, tetos, agora, aoLog, segredos, atualizar, avisar }.

const { ocultarSegredos } = require('./sanitizar.cjs');
const { MOTIVOS_GERAIS, motivoDoErro, custoAContar } = require('./falhas_claude.cjs');
const episodios = require('./episodios.cjs');

// Com menos que isso a análise para no meio e o dinheiro é jogado fora.
const MINIMO_UTIL_USD = 1;
// Nestas falhas o Claude chegou a responder: limite, acesso e instabilidade já passaram.
const FALHAS_COM_RESPOSTA = new Set(['json_invalido', 'orcamento']);

// Critério R1: só cria correção quando todos os requisitos do relatório passam.
function deveCriarCorrecao(relatorio) {
  if (!relatorio || typeof relatorio !== 'object') return false;
  return (
    relatorio.tipo === 'correcao' &&
    relatorio.precisa_humano === false &&
    typeof relatorio.branch === 'string' &&
    relatorio.branch.trim() !== '' &&
    relatorio.gemini_real !== 'reprovado'
  );
}

// Mensagem do commit que o vigia grava pela correção: uma linha, sem quebras nem texto longo.
function mensagemDoCommit(relatorio, tenant) {
  const resumo = String(relatorio?.sintoma || relatorio?.causa || 'correção do vigia')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  return `fix(vigia${tenant ? `/${tenant}` : ''}): ${resumo}`;
}

function normalizarWorkflows(lista) {
  if (!Array.isArray(lista)) return [];
  const limpos = lista.filter((item) => typeof item === 'string').map((item) => item.trim()).filter(Boolean);
  return [...new Set(limpos)];
}

function nomeDoAlvo(item) {
  return item.tenant ?? 'infraestrutura';
}

function textoDoErro(ctx, erro) {
  const bruto = erro instanceof Error ? erro.message : String(erro);
  return ocultarSegredos(bruto, ctx.segredos).replace(/\s+/g, ' ').trim().slice(0, 300);
}

// Cotação do dólar do dia para mostrar valores em reais; sem ela, quem formata usa o padrão.
async function lerCotacao(deps) {
  if (typeof deps?.cotacaoDolar !== 'function') return null;
  try {
    return await deps.cotacaoDolar();
  } catch {
    return null;
  }
}

// Quanto esta análise pode gastar, ou null quando o dia já não comporta uma.
async function calcularTeto(ctx) {
  const { tetoDiaUsd, tetoExecucaoUsd, margem, limites } = ctx;
  const gastoHoje = await ctx.atualizar((est) => ctx.estado.custoDoDia(est, ctx.agora()));
  const minimo = Math.min(MINIMO_UTIL_USD, tetoExecucaoUsd);
  // Arredonda para baixo: para cima, a reserva passaria do teto do dia e seria recusada.
  const tetoPara = (livreUsd) => (livreUsd / margem >= tetoExecucaoUsd
    ? tetoExecucaoUsd
    : Math.floor((livreUsd / margem) * 100) / 100);

  const tetoUsd = tetoPara(tetoDiaUsd - gastoHoje - limites.reservado());
  if (tetoUsd >= minimo) return { tetoUsd, avisos: 0 };
  // O que falta está reservado por uma conversa em andamento e volta sozinho: espera calada.
  if (tetoPara(tetoDiaUsd - gastoHoje) >= minimo) return { tetoUsd: null, avisos: 0 };

  const instante = ctx.agora();
  const chave = `teto:${instante.toISOString().slice(0, 10)}`;
  const avisar = await ctx.atualizar((est) => episodios.podeAvisar(est, chave, instante));
  if (!avisar) return { tetoUsd: null, avisos: 0 };
  await ctx.avisar('teto_diario', {
    gastoUsd: gastoHoje,
    tetoUsd: tetoDiaUsd,
    cotacao: await lerCotacao(ctx.deps),
    volta: episodios.proximaViradaDoTeto(instante),
  });
  return { tetoUsd: null, avisos: 1 };
}

function montarFichaSegura(ctx, { montarFichaFn, repoDir, tenant, marcasMapa }) {
  if (!montarFichaFn || !tenant) return null;
  try {
    return montarFichaFn({ raiz: repoDir, slug: tenant, marcas: marcasMapa });
  } catch (erro) {
    ctx.aoLog(`[vigia] aviso: não foi possível montar ficha para ${tenant}: ${textoDoErro(ctx, erro)}`);
    return null;
  }
}

// Só para tenant simulável; falha não é fatal.
async function atualizarSimulador(ctx, { tenant, ficha }) {
  if (!ficha?.simulavel) return;
  try {
    await ctx.deps.atualizarCopiaSimulador(tenant);
  } catch (erro) {
    ctx.aoLog(`[vigia] aviso: falha ao atualizar cópia do simulador para ${tenant}: ${textoDoErro(ctx, erro)}`);
  }
}

async function limparWorktree(worktreeInfo) {
  if (typeof worktreeInfo?.limpar !== 'function') return;
  try {
    await worktreeInfo.limpar();
  } catch {
    // Falha na remoção da worktree temporária não deve mascarar o resultado da checagem.
  }
}

async function limparPacote(pacoteInfo, fsImpl) {
  if (!pacoteInfo) return;
  try {
    if (typeof pacoteInfo.limpar === 'function') {
      await pacoteInfo.limpar();
    } else if (typeof pacoteInfo.arquivo === 'string' && pacoteInfo.arquivo.trim()) {
      fsImpl.rmSync(pacoteInfo.arquivo, { force: true });
    }
  } catch {
    // Falha na remoção do pacote temporário não deve mascarar o resultado da checagem.
  }
}

async function chamarInvestigador(ctx, params) {
  const liberarVaga = await ctx.limites.adquirir('normal');
  try {
    return await ctx.deps.investigador(params);
  } finally {
    liberarVaga();
  }
}

// O relatório só vale para o branch combinado; outro nome é mudança fora do lugar.
function compararBranch(relatorio, esperado) {
  const recebido = typeof relatorio?.branch === 'string' ? relatorio.branch.trim() : '';
  return recebido && recebido !== esperado ? { esperado, recebido } : null;
}

// Prepara a worktree e o pacote, chama o Claude e descobre o que a correção alcança.
async function analisarCaso(ctx, { item, base, branch, workflowId, marcasMapa, montarFichaFn, repoDir, tetoUsd }) {
  const { deps } = ctx;
  const infraestrutura = item.tenant === null || item.tenant === undefined;
  const analise = {
    resultado: null, worktree: null, base, branch, commit: null, workflowsAfetados: [], branchDivergente: null, tetoUsd,
  };
  let worktreeInfo = null;
  let pacoteInfo = null;

  try {
    const ficha = infraestrutura
      ? null
      : montarFichaSegura(ctx, { montarFichaFn, repoDir, tenant: item.tenant, marcasMapa });
    await atualizarSimulador(ctx, { tenant: item.tenant, ficha });

    const preparada = await deps.prepararWorktree({
      base, branch, tenant: item.tenant, workflowId, assinatura: item.assinatura,
    });
    worktreeInfo = typeof preparada === 'string' ? { worktree: preparada, branch, base } : preparada;
    analise.base = worktreeInfo?.base ?? base;
    analise.branch = worktreeInfo?.branch || branch;

    const pacote = await deps.prepararPacote({
      grupo: item.grupo,
      tenant: item.tenant,
      infraestrutura,
      worktree: worktreeInfo.worktree,
      branch: analise.branch,
      base: analise.base,
      marcas: marcasMapa,
      ficha,
      desatualizada: item.correcaoAntiga,
    });
    pacoteInfo = typeof pacote === 'string' ? { arquivo: pacote } : pacote;

    analise.resultado = await chamarInvestigador(ctx, {
      worktree: worktreeInfo.worktree,
      pacoteArquivo: pacoteInfo?.arquivo,
      tetoUsd,
      simuladorDir: deps.simuladorDir,
      branch: analise.branch,
      base: analise.base,
      grupo: item.grupo,
      tenant: item.tenant,
      infraestrutura,
    });

    if (analise.resultado?.ok === true) {
      analise.branchDivergente = compararBranch(analise.resultado.relatorio, analise.branch);
      if (!analise.branchDivergente && deveCriarCorrecao(analise.resultado.relatorio)) {
        // A correção fica presa ao commit relatado; o diff e a publicação usam esse SHA.
        // O investigador não grava no repositório: o vigia faz o commit e confere o que mudou desde a base.
        analise.commit = await deps.resolverCommit(analise.branch, {
          mensagem: mensagemDoCommit(analise.resultado.relatorio, item.tenant),
          base: analise.base,
        });
        const diff = await deps.calcularWorkflowsAfetados(analise.base, analise.commit);
        analise.workflowsAfetados = normalizarWorkflows(diff);
      }
    }
  } catch (erro) {
    const detalhe = textoDoErro(ctx, erro);
    // O que o Claude já gastou continua valendo, mesmo que a etapa seguinte tenha quebrado.
    analise.resultado = { ok: false, motivo: motivoDoErro(detalhe), detalhe, custoUsd: analise.resultado?.custoUsd ?? null };
  } finally {
    await limparPacote(pacoteInfo, ctx.fsImpl);
    // Com sessão retomável, a worktree fica para a conversa do caso (a limpeza tira depois).
    const retomavel = analise.resultado?.ok === true && analise.resultado.sessionId && worktreeInfo?.worktree;
    if (retomavel) analise.worktree = worktreeInfo.worktree;
    else await limparWorktree(worktreeInfo);
  }
  return analise;
}

// Tira da fila um caso que esgotou as tentativas; se o erro voltar em outro dia, ele entra de novo.
function desistirDoCaso(ctx, est, { item, agora }) {
  ctx.estado.confirmarInvestigada(est, { tenant: item.tenant, assinatura: item.assinatura, agora });
  if (item.correcaoAntiga) {
    ctx.estado.substituirDesatualizada(est, { codigoAntigo: item.correcaoAntiga.codigo, codigoNovo: null });
  }
}

// Registra a falha e avisa só quando há algo novo a dizer. `parar` encerra a rodada: o problema é do Claude.
async function registrarFalha(ctx, { item, analise }) {
  const { resultado, tetoUsd } = analise;
  const motivo = resultado?.motivo || 'falha';
  const detalhe = ocultarSegredos(resultado?.detalhe || 'sem detalhe', ctx.segredos);
  ctx.aoLog(`[vigia] análise de ${item.assinatura} (${nomeDoAlvo(item)}) não terminou: ${motivo} — ${detalhe}`);

  const geral = MOTIVOS_GERAIS.has(motivo);
  const desfecho = await ctx.atualizar((est) => {
    const agora = ctx.agora();
    const custoUsd = custoAContar(resultado, tetoUsd * ctx.margem);
    if (custoUsd > 0) ctx.estado.registrarCusto(est, { usd: custoUsd, agora });
    if (geral) return { avisar: episodios.registrarFalhaGeral(est, { motivo, voltaEm: resultado.voltaEm, agora }) };

    if (FALHAS_COM_RESPOSTA.has(motivo)) episodios.registrarClaudeOk(est);
    const falha = episodios.registrarFalhaDoCaso(est, { tenant: item.tenant, assinatura: item.assinatura, agora });
    if (falha.desistiu) desistirDoCaso(ctx, est, { item, agora });
    return { ...falha, avisar: falha.desistiu || falha.tentativas === 1 };
  });

  if (desfecho.avisar && geral) await ctx.avisar(motivo, { volta: resultado.voltaEm });
  if (desfecho.avisar && !geral) {
    await ctx.avisar('falha_investigador', {
      tenant: nomeDoAlvo(item), motivo, desistiu: desfecho.desistiu, tentativas: desfecho.tentativas,
    });
  }
  return { parar: geral, avisos: desfecho.avisar ? 1 : 0 };
}

// Grava custo, assinatura, correção e conversa num passo só, antes de o código aparecer no grupo.
function gravarDesfecho(ctx, est, { item, analise, relatorio }) {
  const { resultado, branchDivergente, workflowsAfetados, worktree } = analise;
  const agora = ctx.agora();
  const tenant = item.tenant ?? relatorio.tenant ?? 'infraestrutura';

  const custoUsd = custoAContar(resultado, 0);
  if (custoUsd > 0) ctx.estado.registrarCusto(est, { usd: custoUsd, agora });
  episodios.registrarClaudeOk(est);
  episodios.esquecerFalhasDoCaso(est, item);
  ctx.estado.confirmarInvestigada(est, { tenant: item.tenant, assinatura: item.assinatura, agora });

  let correcao = null;
  if (!branchDivergente && workflowsAfetados.length > 0) {
    correcao = ctx.estado.criarCorrecao(est, {
      assinatura: item.assinatura,
      tenant,
      branch: analise.branch,
      base: analise.base,
      commit: analise.commit,
      workflows: workflowsAfetados,
      agora,
      gerarCodigo: ctx.deps.gerarCodigo || ctx.estado.gerarCodigo,
    });
  }
  if (item.correcaoAntiga) {
    ctx.estado.substituirDesatualizada(est, {
      codigoAntigo: item.correcaoAntiga.codigo,
      codigoNovo: correcao ? correcao.codigo : null,
    });
  }
  if (!worktree) return { correcao, conversaId: null };

  // O código da correção identifica a conversa; sem correção, o branch (único por caso).
  const conversaId = correcao ? correcao.codigo : `caso:${analise.branch}`;
  ctx.estado.registrarConversa(est, {
    id: conversaId,
    tipo: 'caso',
    codigo: correcao ? correcao.codigo : null,
    sessionId: resultado.sessionId,
    worktree,
    branch: analise.branch,
    base: analise.base,
    tenant,
    assinatura: item.assinatura ?? null,
    relatorio,
    agora,
  });
  return { correcao, conversaId };
}

// Registra a análise concluída e manda o relatório. Devolve quantos avisos extras saíram.
async function concluirCaso(ctx, { item, analise }) {
  const { resultado, branchDivergente } = analise;
  const relatorio = branchDivergente ? { ...resultado.relatorio, precisa_humano: true } : resultado.relatorio;
  // O gasto de hoje já inclui esta análise (gravarDesfecho registrou o custo).
  const { correcao, conversaId, gastoHojeUsd } = await ctx.atualizar((est) => ({
    ...gravarDesfecho(ctx, est, { item, analise, relatorio }),
    gastoHojeUsd: ctx.estado.custoDoDia(est, ctx.agora()),
  }));

  const texto = ctx.relatorio.formatarMensagem({
    grupo: item.grupo,
    relatorio,
    correcao,
    custoUsd: Number.isFinite(resultado.custoUsd) ? resultado.custoUsd : null,
    custo: {
      cotacao: await lerCotacao(ctx.deps),
      tetoDiaUsd: ctx.tetoDiaUsd,
      gastoHojeUsd,
      plano: resultado.plano ?? null,
    },
    nomes: ctx.nomesClientes,
    agora: ctx.agora(),
  });
  const enviado = await ctx.deps.whatsapp.enviarTexto(ctx.deps.grupoJid, texto, { conversaId });
  // Quem responder ao relatório cai na conversa do caso.
  if (conversaId && typeof enviado?.id === 'string' && enviado.id) {
    await ctx.atualizar((est) => {
      ctx.estado.vincularMensagemRobo(est, { msgId: enviado.id, conversaId, agora: ctx.agora() });
    });
  }

  if (!branchDivergente) return 0;
  ctx.aoLog(`[vigia] branch divergente em ${item.assinatura}: esperado ${branchDivergente.esperado}, recebido ${branchDivergente.recebido}`);
  await ctx.avisar('branch_divergente', { tenant: nomeDoAlvo(item), ...branchDivergente });
  return 1;
}

module.exports = {
  deveCriarCorrecao, mensagemDoCommit, normalizarWorkflows, nomeDoAlvo, calcularTeto, analisarCaso, registrarFalha, concluirCaso,
  lerCotacao,
};
