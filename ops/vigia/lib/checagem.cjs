'use strict';
// Orquestração de uma checagem do vigia (Tarefa 7 + decisões R1 e R2-A).

const fs = require('node:fs');
const path = require('node:path');
const { adquirirTrava: adquirirTravaPadrao } = require('./trava.cjs');
const marcasPadrao = require('./marcas.cjs');
const fichaTenantPadrao = require('./ficha_tenant.cjs');
const { ocultarSegredos, coletarSegredos } = require('./sanitizar.cjs');
const { criarLimitesClaude } = require('./limites_claude.cjs');

const INTERVALO_PADRAO_MS = 45 * 60 * 1000;
const MAX_INVESTIGACOES_PADRAO = 2;
const TETO_EXECUCAO_PADRAO_USD = 5;
const TETO_DIA_PADRAO_USD = 20;
const RAIZ_REPO_PADRAO = path.resolve(__dirname, '..', '..', '..');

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

function normalizarWorkflows(lista) {
  if (!Array.isArray(lista)) return [];
  const vistos = new Set();
  const resultado = [];
  for (const item of lista) {
    if (typeof item !== 'string') continue;
    const limpo = item.trim();
    if (limpo && !vistos.has(limpo)) {
      vistos.add(limpo);
      resultado.push(limpo);
    }
  }
  return resultado;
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

async function limparWorktreeComSeguranca(worktreeInfo) {
  if (!worktreeInfo || typeof worktreeInfo.limpar !== 'function') return;
  try {
    await worktreeInfo.limpar();
  } catch {
    // Falha na remoção da worktree temporária não deve mascarar o resultado da checagem.
  }
}

async function limparPacoteComSeguranca(pacoteInfo, fsImpl) {
  if (!pacoteInfo) return;
  try {
    if (typeof pacoteInfo.limpar === 'function') {
      await pacoteInfo.limpar();
      return;
    }
    if (typeof pacoteInfo.arquivo === 'string' && pacoteInfo.arquivo.trim()) {
      fsImpl.rmSync(pacoteInfo.arquivo, { force: true });
    }
  } catch {
    // Falha na remoção do pacote temporário não deve mascarar o resultado da checagem.
  }
}

function montarFichaSegura({ montarFichaFn, repoDir, tenant, marcasMapa, aoLog, segredos }) {
  if (!montarFichaFn || !tenant) return null;
  try {
    return montarFichaFn({ raiz: repoDir, slug: tenant, marcas: marcasMapa });
  } catch (erro) {
    const msg = ocultarSegredos(
      erro instanceof Error ? erro.message : String(erro),
      segredos,
    );
    aoLog(`[vigia] aviso: não foi possível montar ficha para ${tenant}: ${msg}`);
    return null;
  }
}

const UM_DIA_MS = 24 * 60 * 60 * 1000;

// Registra o aviso da chave e diz se ele já pode sair de novo (no máximo um por dia).
async function podeAvisarHoje({ estadoArquivo, estadoMod, chave, instante }) {
  let avisar = false;
  await estadoMod.atualizarEstado(estadoArquivo, (est) => {
    const avisos = (est.avisosDiarios ||= {});
    for (const [nome, em] of Object.entries(avisos)) {
      if (instante.getTime() - Date.parse(em) >= UM_DIA_MS) delete avisos[nome];
    }
    if (avisos[chave]) return;
    avisos[chave] = instante.toISOString();
    avisar = true;
  });
  return avisar;
}

// Alinha as marcas com o que está no ar; devolve se a rodada pode investigar e quantos avisos saíram.
async function sincronizarMarcas({ deps, modulos, instante, aoLog, segredos }) {
  if (typeof deps.sincronizar !== 'function') return { ok: true, avisos: 0 };

  let anterior = null;
  await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
    anterior = est.sincronizacao || null;
  });

  let resultado;
  try {
    resultado = await deps.sincronizar(anterior);
  } catch (erro) {
    const detalhe = ocultarSegredos(erro?.message || String(erro), segredos).replace(/\s+/g, ' ').slice(0, 300);
    aoLog(`[vigia] sincronização com o que está no ar falhou; rodada sem investigações: ${detalhe}`);
    const avisar = await podeAvisarHoje({
      estadoArquivo: deps.estadoArquivo, estadoMod: modulos.estado, chave: 'sincronizacao_falhou', instante,
    });
    if (avisar) {
      await deps.whatsapp.enviarTexto(deps.grupoJid, modulos.relatorio.formatarAviso('sincronizacao_falhou', { detalhe }));
    }
    return { ok: false, avisos: avisar ? 1 : 0 };
  }

  const ids = resultado.divergentes.map((d) => d.workflowId);
  const avisados = anterior?.avisados || [];
  const temNovo = ids.some((id) => !avisados.includes(id));
  if (temNovo) {
    await deps.whatsapp.enviarTexto(
      deps.grupoJid,
      modulos.relatorio.formatarAviso('fora_do_dev', { nomes: resultado.divergentes.map((d) => d.nome) }),
    );
  }
  // Só depois do envio: se o WhatsApp falhar, o aviso volta na rodada seguinte.
  await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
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
      return { investigados: 0, novos: 0, avisos: 0 };
    }
  }

  const liberarTrava = modulos.adquirirTrava(deps.travaArquivo);
  if (!liberarTrava) {
    return { investigados: 0, novos: 0, avisos: 0 };
  }

  try {
    // 0. Libera worktrees de conversas vencidas ou concluídas; falha aqui não impede a rodada.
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
    const sincronia = await sincronizarMarcas({ deps, modulos, instante: instanteColeta, aoLog, segredos });
    let avisos = sincronia.avisos;

    if (fila.length > 0 && sincronia.ok) {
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
          await deps.whatsapp.enviarTexto(deps.grupoJid, modulos.relatorio.formatarAviso('sem_marcas', {}));
          avisos += 1;
        }
      } else {
        const montarFichaFn =
          typeof deps.montarFicha === 'function'
            ? deps.montarFicha
            : deps.montarFicha === null
              ? null
              : fichaTenantPadrao.montarFicha;
        const repoRaizFicha = deps.repoDir || RAIZ_REPO_PADRAO;

        // Caso sem marca não conta: os que têm base seguem na mesma rodada.
        let tentativas = 0;
        for (const item of fila) {
          if (tentativas >= maxInvestigacoes) break;
          const ehInfraestrutura = item.tenant === null || item.tenant === undefined;
          const nomeAlvo = ehInfraestrutura ? 'infraestrutura' : item.tenant;

          // 4. Confere teto diário antes de iniciar cada investigação.
          let gastoHoje = 0;
          await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
            gastoHoje = modulos.estado.custoDoDia(est, agora());
          });

          // Conversas em andamento já reservaram parte do dia; o que sobra é o teto desta investigação.
          const restanteDia = Number((tetoDiaUsd - gastoHoje - limites.reservado()).toFixed(4));
          const tetoExecucaoAtual = Number(Math.min(tetoExecucaoUsd, restanteDia).toFixed(4));
          if (restanteDia <= 0) {
            const avisoTeto = modulos.relatorio.formatarAviso('teto_diario', {
              gastoUsd: gastoHoje,
              tetoUsd: tetoDiaUsd,
            });
            await deps.whatsapp.enviarTexto(deps.grupoJid, avisoTeto);
            avisos += 1;
            break;
          }

          const branchNome = gerarNomeBranch(instanteColeta, tentativas + 1);
          const workflowId =
            extrairWorkflowId(item) ||
            (!ehInfraestrutura && typeof deps.workflowDoTenant === 'function' ? deps.workflowDoTenant(item.tenant) : null);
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
            const avisar = await podeAvisarHoje({
              estadoArquivo: deps.estadoArquivo,
              estadoMod: modulos.estado,
              chave: `sem_marca:${workflowId || 'geral'}`,
              instante: instanteColeta,
            });
            if (!avisar) continue;
            const detalheBase = workflowId
              ? `Marca no-ar/${workflowId} não encontrada no repositório`
              : 'Nenhuma marca no-ar/* com data válida para definir a base';
            const avisoSemMarca = modulos.relatorio.formatarAviso('falha_investigador', {
              tenant: nomeAlvo,
              motivo: 'sem_marca',
              detalhe: detalheBase,
            });
            await deps.whatsapp.enviarTexto(deps.grupoJid, avisoSemMarca);
            avisos += 1;
            continue;
          }
          tentativas += 1;

          let worktreeInfo = null;
          let pacoteInfo = null;
          let resultado = null;
          let workflowsAfetados = [];
          let commitCorrecao = null;
          let manterWorktree = false;
          let baseEfetiva = base;
          let branchEfetivo = branchNome;
          let branchDivergente = false;

          try {
            try {
              const ficha = !ehInfraestrutura
                ? montarFichaSegura({
                    montarFichaFn,
                    repoDir: repoRaizFicha,
                    tenant: item.tenant,
                    marcasMapa,
                    aoLog,
                    segredos,
                  })
                : null;

              // Atualiza cópia do simulador só para tenant simulável; falha não é fatal.
              if (!ehInfraestrutura && ficha && ficha.simulavel) {
                try {
                  await deps.atualizarCopiaSimulador(item.tenant);
                } catch (erroSimulador) {
                  const msgSim = ocultarSegredos(
                    erroSimulador instanceof Error ? erroSimulador.message : String(erroSimulador),
                    segredos,
                  );
                  aoLog(
                    `[vigia] aviso: falha ao atualizar cópia do simulador para ${item.tenant}: ${msgSim}`,
                  );
                }
              }

              const wtRetorno = await deps.prepararWorktree({
                base,
                branch: branchNome,
                tenant: item.tenant,
                workflowId,
                assinatura: item.assinatura,
              });
              worktreeInfo =
                typeof wtRetorno === 'string'
                  ? { worktree: wtRetorno, branch: branchNome, base }
                  : wtRetorno;

              baseEfetiva = worktreeInfo?.base ?? base;
              branchEfetivo = worktreeInfo?.branch || branchNome;

              const pacoteRetorno = await deps.prepararPacote({
                grupo: item.grupo,
                tenant: item.tenant,
                infraestrutura: ehInfraestrutura,
                worktree: worktreeInfo.worktree,
                branch: branchEfetivo,
                base: baseEfetiva,
                marcas: marcasMapa,
                ficha,
                desatualizada: item.correcaoAntiga,
              });
              pacoteInfo =
                typeof pacoteRetorno === 'string'
                  ? { arquivo: pacoteRetorno }
                  : pacoteRetorno;

              // Reserva o teto antes e ocupa uma das vagas de claude (compartilhadas com a conversa).
              const reserva = limites.reservar(tetoExecucaoAtual);
              if (!reserva.ok) {
                throw new Error('Teto do dia já reservado por outras chamadas do Claude.');
              }
              const liberarVaga = await limites.adquirir('normal');
              try {
                resultado = await deps.investigador({
                  worktree: worktreeInfo.worktree,
                  pacoteArquivo: pacoteInfo?.arquivo,
                  tetoUsd: tetoExecucaoAtual,
                  simuladorDir: deps.simuladorDir,
                  branch: branchEfetivo,
                  base: baseEfetiva,
                  grupo: item.grupo,
                  tenant: item.tenant,
                  infraestrutura: ehInfraestrutura,
                });
              } finally {
                liberarVaga();
                // O custo real é gravado logo abaixo com registrarCusto.
                reserva.confirmar();
              }

              if (resultado && resultado.ok === true) {
                const branchRelatorio =
                  typeof resultado.relatorio?.branch === 'string'
                    ? resultado.relatorio.branch.trim()
                    : null;
                // Objeto (verdadeiro) com os dois nomes para o aviso, ou false.
                branchDivergente = branchRelatorio && branchRelatorio !== branchEfetivo
                  ? { esperado: branchEfetivo, recebido: branchRelatorio }
                  : false;

                if (!branchDivergente && deveCriarCorrecao(resultado.relatorio)) {
                  // A correção fica presa ao commit relatado; o diff e a publicação usam esse SHA.
                  commitCorrecao = await deps.resolverCommit(branchEfetivo);
                  const diff = await deps.calcularWorkflowsAfetados(baseEfetiva, commitCorrecao);
                  workflowsAfetados = normalizarWorkflows(diff);
                }
              }
            } catch (erroEtapa) {
              const msgBruta = erroEtapa instanceof Error ? erroEtapa.message : String(erroEtapa);
              const msgOculta = ocultarSegredos(msgBruta, segredos);
              const msgLimpa = msgOculta.replace(/\s+/g, ' ').trim().slice(0, 300);
              resultado = {
                ok: false,
                motivo: 'falha',
                detalhe: msgLimpa || 'Erro inesperado durante a investigação.',
              };
            }
          } finally {
            await limparPacoteComSeguranca(pacoteInfo, fsImpl);
            // Com sessão retomável, a worktree fica para a conversa do caso (a limpeza tira depois).
            manterWorktree = Boolean(
              resultado && resultado.ok === true && typeof resultado.sessionId === 'string' && resultado.sessionId && worktreeInfo?.worktree,
            );
            if (!manterWorktree) await limparWorktreeComSeguranca(worktreeInfo);
          }

          const custoUsd =
            typeof resultado?.custoUsd === 'number' && Number.isFinite(resultado.custoUsd)
              ? resultado.custoUsd
              : null;

          if (!resultado || resultado.ok !== true) {
            if (custoUsd !== null && custoUsd > 0) {
              await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
                modulos.estado.registrarCusto(est, { usd: custoUsd, agora: agora() });
              });
            }

            const motivo = resultado?.motivo || 'falha';
            if (motivo === 'limite_plano') {
              const avisoLimite = modulos.relatorio.formatarAviso('limite_plano', {
                tenant: nomeAlvo,
              });
              await deps.whatsapp.enviarTexto(deps.grupoJid, avisoLimite);
              avisos += 1;
              break;
            }

            const avisoFalha = modulos.relatorio.formatarAviso('falha_investigador', {
              tenant: nomeAlvo,
              motivo,
              detalhe: resultado?.detalhe || 'Erro inesperado durante a investigação.',
            });
            await deps.whatsapp.enviarTexto(deps.grupoJid, avisoFalha);
            avisos += 1;
            continue;
          }

          const relatorioEfetivo = branchDivergente
            ? { ...resultado.relatorio, precisa_humano: true }
            : resultado.relatorio;

          // 5. Persiste custo, confirmação da assinatura e correção antes de enviar o código ao grupo.
          let correcaoCriada = null;
          let conversaId = null;
          await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
            const instanteFim = agora();
            if (custoUsd !== null && custoUsd > 0) {
              modulos.estado.registrarCusto(est, { usd: custoUsd, agora: instanteFim });
            }

            modulos.estado.confirmarInvestigada(est, {
              tenant: item.tenant,
              assinatura: item.assinatura,
              agora: instanteFim,
            });

            if (!branchDivergente && workflowsAfetados.length > 0) {
              correcaoCriada = modulos.estado.criarCorrecao(est, {
                assinatura: item.assinatura,
                tenant: item.tenant ?? relatorioEfetivo.tenant ?? 'infraestrutura',
                branch: branchEfetivo,
                base: baseEfetiva,
                commit: commitCorrecao,
                workflows: workflowsAfetados,
                agora: instanteFim,
                gerarCodigo: deps.gerarCodigo || modulos.estado.gerarCodigo,
              });
            }

            if (item.correcaoAntiga) {
              modulos.estado.substituirDesatualizada(est, {
                codigoAntigo: item.correcaoAntiga.codigo,
                codigoNovo: correcaoCriada ? correcaoCriada.codigo : null,
              });
            }

            if (manterWorktree) {
              // O código da correção identifica a conversa; sem correção, o branch (único por caso).
              conversaId = correcaoCriada ? correcaoCriada.codigo : `caso:${branchEfetivo}`;
              modulos.estado.registrarConversa(est, {
                id: conversaId,
                tipo: 'caso',
                codigo: correcaoCriada ? correcaoCriada.codigo : null,
                sessionId: resultado.sessionId,
                worktree: worktreeInfo.worktree,
                branch: branchEfetivo,
                base: baseEfetiva,
                tenant: item.tenant ?? relatorioEfetivo.tenant ?? 'infraestrutura',
                assinatura: item.assinatura ?? null,
                agora: instanteFim,
              });
            }
          });

          const textoRelatorio = modulos.relatorio.formatarMensagem({
            grupo: item.grupo,
            relatorio: relatorioEfetivo,
            correcao: correcaoCriada,
            custoUsd,
          });
          const enviado = await deps.whatsapp.enviarTexto(deps.grupoJid, textoRelatorio);
          // Quem responder ao relatório cai na conversa do caso.
          if (conversaId && enviado && typeof enviado.id === 'string' && enviado.id) {
            await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
              modulos.estado.vincularMensagemRobo(est, { msgId: enviado.id, conversaId, agora: agora() });
            });
          }

          if (branchDivergente) {
            const avisoBranch = modulos.relatorio.formatarAviso('branch_divergente', {
              tenant: nomeAlvo,
              esperado: branchDivergente.esperado,
              recebido: branchDivergente.recebido,
            });
            await deps.whatsapp.enviarTexto(deps.grupoJid, avisoBranch);
            avisos += 1;
          }

          investigados += 1;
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
  INTERVALO_PADRAO_MS,
  MAX_INVESTIGACOES_PADRAO,
  TETO_EXECUCAO_PADRAO_USD,
  TETO_DIA_PADRAO_USD,
};
