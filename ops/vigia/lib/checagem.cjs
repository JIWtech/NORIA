'use strict';
// Orquestração de uma checagem do vigia (Tarefa 7 + decisões da rodada R1).

const { adquirirTrava: adquirirTravaPadrao } = require('./trava.cjs');
const marcasPadrao = require('./marcas.cjs');

const INTERVALO_PADRAO_MS = 45 * 60 * 1000;
const MAX_INVESTIGACOES_PADRAO = 2;
const TETO_EXECUCAO_PADRAO_USD = 5;
const TETO_DIA_PADRAO_USD = 20;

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

function obterCommitUnicoDasMarcas(marcasMapa) {
  const commits = new Set(Object.values(marcasMapa || {}).filter(Boolean));
  return commits.size === 1 ? [...commits][0] : null;
}

function resolverBaseDaMarca(item, marcasMapa, { lerMarca, git, basePadrao, workflowId }) {
  if (workflowId) {
    const chave = `${marcasPadrao.PREFIXO_MARCA}${workflowId}`;
    if (marcasMapa[chave]) return marcasMapa[chave];
    if (typeof lerMarca === 'function') {
      const lida = lerMarca(git, workflowId);
      if (lida) return lida;
    }
  }

  return obterCommitUnicoDasMarcas(marcasMapa) || basePadrao || null;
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

function montarFilaInvestigacao({ desatualizadas, gruposNovos, todosGrupos, instanteColeta }) {
  const porAssinatura = new Map();
  for (const grupo of todosGrupos) {
    if (grupo && typeof grupo.assinatura === 'string') {
      porAssinatura.set(grupo.assinatura, grupo);
    }
  }

  const fila = [];
  const assinaturasNaFila = new Set();

  // Correções desatualizadas têm prioridade para voltar com código novo.
  for (const correcaoAntiga of desatualizadas) {
    if (!correcaoAntiga || !correcaoAntiga.assinatura) continue;
    if (assinaturasNaFila.has(correcaoAntiga.assinatura)) continue;

    const grupoAtual = porAssinatura.get(correcaoAntiga.assinatura) || {
      tenant: correcaoAntiga.tenant ?? null,
      assinatura: correcaoAntiga.assinatura,
      ocorrencias: 1,
      exemplos: [],
      ultimo: instanteColeta,
    };

    assinaturasNaFila.add(correcaoAntiga.assinatura);
    fila.push({
      tenant: correcaoAntiga.tenant ?? grupoAtual.tenant ?? null,
      assinatura: correcaoAntiga.assinatura,
      grupo: grupoAtual,
      correcaoAntiga,
    });
  }

  for (const grupo of gruposNovos) {
    if (!grupo || !grupo.assinatura) continue;
    if (assinaturasNaFila.has(grupo.assinatura)) continue;
    assinaturasNaFila.add(grupo.assinatura);
    fila.push({
      tenant: grupo.tenant ?? null,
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

async function limparWorktreeComSeguranca(worktreeInfo) {
  if (!worktreeInfo || typeof worktreeInfo.limpar !== 'function') return;
  try {
    await worktreeInfo.limpar();
  } catch {
    // Falha na remoção da worktree temporária não deve mascarar o resultado da checagem.
  }
}

// Executa um ciclo completo de checagem do vigia respeitando trava, limites e tetos.
async function executarChecagem(deps) {
  validarDependencias(deps);
  const modulos = resolverModulos(deps);
  const agora = typeof deps.agora === 'function' ? deps.agora : () => new Date();
  const maxInvestigacoes = deps.maxInvestigacoes ?? MAX_INVESTIGACOES_PADRAO;
  const tetoExecucaoUsd = deps.tetoExecucaoUsd ?? TETO_EXECUCAO_PADRAO_USD;
  const tetoDiaUsd = deps.tetoDiaUsd ?? TETO_DIA_PADRAO_USD;

  const liberarTrava = modulos.adquirirTrava(deps.travaArquivo);
  if (!liberarTrava) {
    return { investigados: 0, novos: 0, avisos: 0 };
  }

  try {
    // 1. Lê ponto de controle e correções desatualizadas sem segurar estado em memória.
    let pontoControleAtual = null;
    let desatualizadas = [];
    await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
      pontoControleAtual = est.pontoControle || null;
      desatualizadas = (est.correcoes || [])
        .filter((c) => c && c.status === 'desatualizada')
        .map((c) => ({ ...c }));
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

    // 3. Avalia assinaturas novas sem marcá-las como investigadas ainda.
    const gruposNovos = [];
    if (grupos.length > 0) {
      await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
        for (const grupo of grupos) {
          const avaliacao = modulos.estado.avaliarAssinatura(est, {
            tenant: grupo.tenant,
            assinatura: grupo.assinatura,
            ocorrencias: grupo.ocorrencias,
            agora: instanteColeta,
          });
          if (avaliacao && avaliacao.nova) {
            gruposNovos.push(grupo);
          }
        }
        desatualizadas = (est.correcoes || [])
          .filter((c) => c && c.status === 'desatualizada')
          .map((c) => ({ ...c }));
      });
    }

    const fila = montarFilaInvestigacao({
      desatualizadas,
      gruposNovos,
      todosGrupos: grupos,
      instanteColeta,
    });

    let investigados = 0;
    let avisos = 0;

    if (fila.length > 0) {
      const marcasMapa = lerMarcasDisponiveis(deps, modulos.marcas);
      const limite = Math.min(fila.length, maxInvestigacoes);

      for (let indice = 0; indice < limite; indice += 1) {
        const item = fila[indice];
        const ehInfraestrutura = item.tenant === null || item.tenant === undefined;
        const nomeAlvo = ehInfraestrutura ? 'infraestrutura' : item.tenant;

        // 4. Confere teto diário antes de iniciar cada investigação.
        let gastoHoje = 0;
        await modulos.estado.atualizarEstado(deps.estadoArquivo, (est) => {
          gastoHoje = modulos.estado.custoDoDia(est, agora());
        });

        const restanteDia = Number((tetoDiaUsd - gastoHoje).toFixed(4));
        if (restanteDia <= 0) {
          const avisoTeto = modulos.relatorio.formatarAviso('teto_diario', {
            gastoUsd: gastoHoje,
            tetoDiaUsd,
          });
          await deps.whatsapp.enviarTexto(deps.grupoJid, avisoTeto);
          avisos += 1;
          break;
        }

        const tetoExecucaoAtual = Number(Math.min(tetoExecucaoUsd, restanteDia).toFixed(4));
        const branchNome = gerarNomeBranch(instanteColeta, indice + 1);
        const workflowId = extrairWorkflowId(item);
        const lerMarcaFn = deps.git || deps.marcas?.lerMarca ? modulos.marcas.lerMarca : null;
        const base =
          typeof deps.resolverBase === 'function'
            ? await deps.resolverBase(item, marcasMapa)
            : resolverBaseDaMarca(item, marcasMapa, {
                lerMarca: lerMarcaFn,
                git: deps.git,
                basePadrao: deps.basePadrao,
                workflowId,
              });

        let worktreeInfo = null;
        let resultado = null;
        let workflowsAfetados = [];
        let baseEfetiva = base;

        try {
          try {
            // Erro do n8n (tenant null) é infraestrutura: não atualiza cópia do simulador.
            if (!ehInfraestrutura) {
              await deps.atualizarCopiaSimulador(item.tenant);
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
            const branchEfetivo = worktreeInfo?.branch || branchNome;

            const pacoteArquivo = await deps.prepararPacote({
              grupo: item.grupo,
              tenant: item.tenant,
              infraestrutura: ehInfraestrutura,
              worktree: worktreeInfo.worktree,
              branch: branchEfetivo,
              base: baseEfetiva,
              marcas: marcasMapa,
              desatualizada: item.correcaoAntiga,
            });

            resultado = await deps.investigador({
              worktree: worktreeInfo.worktree,
              pacoteArquivo,
              tetoUsd: tetoExecucaoAtual,
              simuladorDir: deps.simuladorDir,
              branch: branchEfetivo,
              base: baseEfetiva,
              grupo: item.grupo,
              tenant: item.tenant,
              infraestrutura: ehInfraestrutura,
            });

            if (resultado && resultado.ok === true && deveCriarCorrecao(resultado.relatorio)) {
              const diff = await deps.calcularWorkflowsAfetados(
                baseEfetiva,
                resultado.relatorio.branch.trim(),
              );
              workflowsAfetados = normalizarWorkflows(diff);
            }
          } catch (erroEtapa) {
            const msgBruta = erroEtapa instanceof Error ? erroEtapa.message : String(erroEtapa);
            const msgLimpa = msgBruta.replace(/\s+/g, ' ').trim().slice(0, 300);
            resultado = {
              ok: false,
              motivo: 'falha',
              detalhe: msgLimpa || 'Erro inesperado durante a investigação.',
            };
          }
        } finally {
          await limparWorktreeComSeguranca(worktreeInfo);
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

        // 5. Persiste custo, confirmação da assinatura e correção antes de enviar o código ao grupo.
        let correcaoCriada = null;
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

          if (workflowsAfetados.length > 0) {
            correcaoCriada = modulos.estado.criarCorrecao(est, {
              assinatura: item.assinatura,
              tenant: item.tenant ?? resultado.relatorio.tenant ?? 'infraestrutura',
              branch: resultado.relatorio.branch.trim(),
              base: baseEfetiva,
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
        });

        const textoRelatorio = modulos.relatorio.formatarMensagem({
          grupo: item.grupo,
          relatorio: resultado.relatorio,
          correcao: correcaoCriada,
          custoUsd,
        });
        await deps.whatsapp.enviarTexto(deps.grupoJid, textoRelatorio);
        investigados += 1;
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
  gerarNomeBranch,
  deveCriarCorrecao,
  INTERVALO_PADRAO_MS,
  MAX_INVESTIGACOES_PADRAO,
  TETO_EXECUCAO_PADRAO_USD,
  TETO_DIA_PADRAO_USD,
};
