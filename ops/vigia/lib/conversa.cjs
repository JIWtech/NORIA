'use strict';

// Conversa da IA com a equipe no grupo. Cada conversa (de um caso, ou a geral do dia) tem
// em memória a execução em andamento e a fila de mensagens; o estado persistente passa
// sempre por atualizarEstado. Publicar nunca acontece aqui: só pelo `publicar CÓDIGO`.

const {
  mascarar,
  formatarAviso: formatarAvisoPadrao,
  formatarMensagem: formatarMensagemPadrao,
  validarRelatorio,
} = require('./relatorio.cjs');
const { ocultarSegredos } = require('./sanitizar.cjs');
const { validarRespostaConversa } = require('./conversa_claude.cjs');
const { deveCriarCorrecao: deveCriarCorrecaoPadrao } = require('./checagem.cjs');

const TEXTO_VENDO = '🔎 vendo…';
const TEXTO_PAREI = '⏹️ parei.';
const TEXTO_NADA_RODANDO = 'Nada rodando agora.';
const PREFIXO_PARALELA = '(enquanto ajusto) ';
const TEXTO_VENCIDA = 'Essa conversa venceu. Para retomar, me mencione no grupo.';
const TEXTO_DESATUALIZADA =
  'Esse caso ficou desatualizado: vou reinvestigar sobre o que está no ar e o código novo vem no próximo relatório.';
const REGEX_PARAR = /^(parar|para|cancela)[\s.!?…]*$/i;
const JANELA_24H_MS = 24 * 60 * 60 * 1000;
const FUSO_MS = -3 * 60 * 60 * 1000;
const HORAS_RETRATO_PADRAO = 24;
const STATUS_CORRECAO_ENCERRADA = new Set(['publicada', 'recusada', 'substituida', 'vencida']);
const MOTIVOS_SEM_CUSTO_CONHECIDO = new Set(['cancelado', 'tempo']);

function textoAnotado(nome) {
  return `📝 anotado, ${nome}. Entra quando eu terminar.`;
}

// Dia no horário de Brasília (UTC−3): a conversa geral recomeça a cada dia.
function diaLocal(agora) {
  return new Date(agora.getTime() + FUSO_MS).toISOString().slice(0, 10);
}

function mensagemDaEquipe(m) {
  return {
    nome: m.autor.nome,
    texto: m.texto,
    ...(m.textoCitado ? { citado: m.textoCitado, citaRobo: m.citaRobo === true } : {}),
  };
}

function citacao(m) {
  return m ? { id: m.msgId, texto: m.texto } : undefined;
}

function validarDeps(deps) {
  const obrigatorias = [
    'estadoArquivo', 'estadoMod', 'whatsapp', 'grupoJid', 'limites', 'executarClaude',
    'montarChamadaConversa', 'montarRetrato', 'resolverCommit', 'calcularWorkflowsAfetados',
    'prepararWorktreeGeral',
  ];
  for (const nome of obrigatorias) {
    if (deps[nome] === undefined || deps[nome] === null) throw new Error(`${nome} é obrigatório`);
  }
}

function criarConversador(deps) {
  validarDeps(deps);
  const est = deps.estadoMod;
  const agora = typeof deps.agora === 'function' ? deps.agora : () => new Date();
  const aoLog = typeof deps.aoLog === 'function' ? deps.aoLog : () => {};
  const formatarAviso = deps.formatarAviso || formatarAvisoPadrao;
  const formatarMensagem = deps.formatarMensagem || formatarMensagemPadrao;
  const deveCriarCorrecao = deps.deveCriarCorrecao || deveCriarCorrecaoPadrao;
  const segredos = Array.isArray(deps.segredos) ? deps.segredos : [];
  const tetoConversaUsd = deps.tetoConversaUsd ?? 1;
  const tetoAjusteUsd = deps.tetoAjusteUsd ?? 5;

  // id da conversa -> { ocupada: null | { modo, controller }, fila: [], paralelas: n }
  const memoria = new Map();
  let ativos = 0;
  const aguardando = [];

  const atualizar = (fn) => est.atualizarEstado(deps.estadoArquivo, fn);
  const lerEstado = () => est.carregarEstado(deps.estadoArquivo);
  const lerConversa = (id) => lerEstado().conversas[id] || null;

  function comecar() {
    ativos += 1;
  }

  function terminar() {
    ativos -= 1;
    if (ativos === 0) aguardando.splice(0).forEach((resolver) => resolver());
  }

  function aguardarOcioso() {
    if (ativos === 0) return Promise.resolve();
    return new Promise((resolver) => aguardando.push(resolver));
  }

  // Trabalho em segundo plano: o webhook responde logo, e o desligamento espera por aguardarOcioso.
  function rodar(tarefa) {
    comecar();
    Promise.resolve()
      .then(tarefa)
      .catch((erro) => aoLog(`[conversa] erro inesperado: ${ocultarSegredos(String(erro?.message || erro), segredos)}`))
      .finally(terminar);
  }

  function obterMemoria(id) {
    if (!memoria.has(id)) memoria.set(id, { ocupada: null, fila: [], paralelas: 0, controllersParalelas: new Set() });
    return memoria.get(id);
  }

  function soltarMemoriaSeOciosa(id) {
    const mem = memoria.get(id);
    if (mem && !mem.ocupada && mem.fila.length === 0 && mem.paralelas === 0) memoria.delete(id);
  }

  // Envia ao grupo e liga a mensagem à conversa: quem responder a ela continua a mesma conversa.
  async function enviar(texto, { citar, conversaId } = {}) {
    const enviado = await deps.whatsapp.enviarTexto(deps.grupoJid, texto, citar ? { citar } : {});
    const id = enviado && typeof enviado.id === 'string' && enviado.id ? enviado.id : null;
    if (id && conversaId) {
      atualizar((e) => {
        if (e.conversas[conversaId]) est.vincularMensagemRobo(e, { msgId: id, conversaId, agora: agora() });
      });
    }
    return id;
  }

  function enviarResposta(texto, m, conversaId, prefixo = '') {
    const limpo = mascarar(ocultarSegredos(String(texto), segredos));
    return enviar(`${prefixo}${limpo}`, { citar: citacao(m), conversaId });
  }

  async function avisarTeto(m, conversaId) {
    const dia = diaLocal(agora());
    const jaAvisou = atualizar((e) => {
      if (e.avisoTetoConversaEm === dia) return true;
      e.avisoTetoConversaEm = dia;
      return false;
    });
    if (!jaAvisou) await enviar(formatarAviso('teto_conversa'), { citar: citacao(m), conversaId });
  }

  // Uma chamada do claude: reserva o teto, ocupa uma vaga e registra o custo real.
  async function chamarClaude(id, opcoes) {
    const { modo, prioridade, tetoUsd, signal, validar, avisoInicial, citarTeto } = opcoes;
    const reserva = deps.limites.reservar(tetoUsd);
    if (!reserva.ok) {
      await avisarTeto(citarTeto, id);
      return null;
    }
    let liberarVaga = null;
    try {
      if (avisoInicial) await enviar(TEXTO_VENDO, { citar: citacao(avisoInicial), conversaId: id });
      liberarVaga = await deps.limites.adquirir(prioridade);
      const resumosParalelos = opcoes.consumirResumos
        ? atualizar((e) => est.consumirResumosParalelos(e, id))
        : [];
      const chamada = deps.montarChamadaConversa({
        modo,
        sessionId: opcoes.sessionId || null,
        worktree: opcoes.worktree,
        mensagens: opcoes.mensagens || [],
        retrato: opcoes.retrato,
        resumosParalelos,
        avisosRecentes: opcoes.avisosRecentes || [],
        instrucaoAjuste: opcoes.instrucaoAjuste,
        pedidoPor: opcoes.pedidoPor,
        tetoUsd,
      });
      const resultado = await deps.executarClaude(chamada, { signal, validar });
      const custo = resultado?.custoUsd;
      if (typeof custo === 'number' && Number.isFinite(custo) && custo > 0) {
        atualizar((e) => est.registrarCusto(e, { usd: custo, agora: agora() }));
      } else if (MOTIVOS_SEM_CUSTO_CONHECIDO.has(resultado?.motivo)) {
        // Processo morto (parar ou tempo) não informa o gasto: conta o teto reservado, para o teto do dia valer.
        const margem = Number.isFinite(deps.limites.margem) ? deps.limites.margem : 1;
        atualizar((e) => est.registrarCusto(e, { usd: tetoUsd * margem, agora: agora() }));
      }
      return resultado;
    } finally {
      if (liberarVaga) liberarVaga();
      reserva.confirmar();
    }
  }

  function guardarSessao(id, sessionId) {
    atualizar((e) => est.tocarConversa(e, { id, agora: agora(), sessionId }));
  }

  // Pergunta (ou paralela) com o pedido de retrato tratado uma vez: devolve a resposta final ou null.
  async function perguntar(id, conversa, { modo, prioridade, mensagens, signal, m, avisoInicial, consumirResumos }) {
    const base = { modo, prioridade, tetoUsd: tetoConversaUsd, signal, validar: validarRespostaConversa, citarTeto: m, worktree: conversa.worktree };
    const primeira = await chamarClaude(id, {
      ...base, sessionId: conversa.sessionId, mensagens, avisoInicial, consumirResumos,
      // Na conversa geral, "desconsidera" pode se referir a um aviso que ninguém citou.
      avisosRecentes: conversa.tipo === 'geral' ? est.listarAvisosRecentes(lerEstado(), agora()) : [],
    });
    if (!(await resultadoUtil(primeira, m, id))) return null;
    if (modo === 'pergunta') guardarSessao(id, primeira.sessionId);
    const resposta = primeira.relatorio;
    if (resposta.acao !== 'precisa_retrato') return resposta;

    let retrato;
    try {
      retrato = await deps.montarRetrato({
        slug: resposta.tenant,
        periodoHoras: resposta.periodo_horas ?? HORAS_RETRATO_PADRAO,
      });
    } catch (erro) {
      if (erro?.code === 'TENANT_DESCONHECIDO') {
        return { resposta: `Não conheço o tenant ${resposta.tenant}.`, acao: 'nenhuma' };
      }
      aoLog(`[conversa] falha ao montar retrato: ${ocultarSegredos(String(erro?.message || erro), segredos)}`);
      await enviar(formatarAviso('conversa_falhou', { motivo: 'retrato' }), { citar: citacao(m), conversaId: id });
      return null;
    }

    const segunda = await chamarClaude(id, {
      ...base, sessionId: primeira.sessionId || conversa.sessionId, mensagens: [], retrato,
    });
    if (!(await resultadoUtil(segunda, m, id))) return null;
    if (modo === 'pergunta') guardarSessao(id, segunda.sessionId);
    // Um segundo pedido de retrato não gera outro: vale como resposta final.
    return segunda.relatorio.acao === 'precisa_retrato'
      ? { ...segunda.relatorio, acao: 'nenhuma' }
      : segunda.relatorio;
  }

  async function resultadoUtil(resultado, m, id) {
    if (!resultado) return false;
    if (resultado.ok === true) return true;
    if (resultado.motivo !== 'cancelado') {
      await enviar(formatarAviso('conversa_falhou', { motivo: resultado.motivo }), { citar: citacao(m), conversaId: id });
    }
    return false;
  }

  async function garantirConversa(id) {
    const existente = lerConversa(id);
    if (existente) return existente;
    const { worktree } = await deps.prepararWorktreeGeral();
    return atualizar((e) => est.registrarConversa(e, { id, tipo: 'geral', worktree, agora: agora() }));
  }

  async function responder(id, mensagens, mem, avisoInicial) {
    const ultima = mensagens[mensagens.length - 1];
    const conversa = await garantirConversa(id);
    const resposta = await perguntar(id, conversa, {
      modo: 'pergunta',
      prioridade: 'alta',
      mensagens: mensagens.map(mensagemDaEquipe),
      signal: mem.ocupada.controller.signal,
      m: ultima,
      avisoInicial,
      consumirResumos: true,
    });
    if (!resposta) return;
    await enviarResposta(resposta.resposta, ultima, id);
    // Ajuste só existe na conversa de um caso; na geral a resposta basta.
    if (resposta.acao === 'ajustar' && conversa.tipo === 'caso') {
      await ajustar(id, mem, {
        instrucao: resposta.instrucao_ajuste,
        autorNome: ultima.autor.nome,
        mensagens: [],
        m: ultima,
      });
    }
  }

  function correcaoDesatualizada(codigo) {
    return Boolean(lerEstado().correcoes.find((c) => c.codigo === codigo)?.desatualizarAoFim);
  }

  function liberarCorrecao(codigo) {
    if (!codigo) return;
    try {
      atualizar((e) => est.encerrarAjuste(e, { codigo, codigoNovo: null }));
    } catch (erro) {
      aoLog(`[conversa] ao liberar ${codigo}: ${erro.message}`);
    }
  }

  async function ajustar(id, mem, pedido) {
    const controller = new AbortController();
    mem.ocupada = { modo: 'ajuste', controller };
    const conversa = lerConversa(id);
    const codigo = conversa.codigo;

    if (codigo) {
      const inicio = atualizar((e) => est.iniciarAjuste(e, { codigo, agora: agora() }));
      if (!inicio.ok) {
        await enviar(`Não dá para ajustar ${codigo} agora: a correção não está pendente.`, { citar: citacao(pedido.m), conversaId: id });
        return;
      }
    }

    let concluido = false;
    try {
      const resultado = await chamarClaude(id, {
        modo: 'ajuste',
        prioridade: 'normal',
        tetoUsd: tetoAjusteUsd,
        signal: controller.signal,
        validar: validarRelatorio,
        citarTeto: pedido.m,
        sessionId: conversa.sessionId,
        worktree: conversa.worktree,
        mensagens: pedido.mensagens,
        instrucaoAjuste: pedido.instrucao,
        pedidoPor: pedido.autorNome,
        consumirResumos: true,
      });
      if (!resultado || controller.signal.aborted) return;
      if (resultado.ok !== true) {
        if (resultado.motivo !== 'cancelado') {
          await enviar(formatarAviso('ajuste_falhou', { codigo, motivo: resultado.motivo, detalhe: resultado.detalhe }), { conversaId: id });
        }
        return;
      }
      guardarSessao(id, resultado.sessionId);

      // Outra correção do mesmo workflow foi publicada durante o ajuste: nada de correção nova.
      if (codigo && correcaoDesatualizada(codigo)) {
        concluido = true;
        atualizar((e) => est.encerrarAjuste(e, { codigo, codigoNovo: null }));
        await enviar(TEXTO_DESATUALIZADA, { conversaId: id });
        return;
      }

      const relatorio = resultado.relatorio;
      if (relatorio.branch !== conversa.branch) {
        await enviar(formatarAviso('ajuste_falhou', { codigo, motivo: 'branch_divergente' }), { conversaId: id });
        return;
      }
      const correcaoAtual = codigo ? lerEstado().correcoes.find((c) => c.codigo === codigo) : null;
      const commitAnterior = correcaoAtual?.commit || conversa.base;
      const commitNovo = await deps.resolverCommit(conversa.branch);
      if (commitNovo === commitAnterior || !deveCriarCorrecao(relatorio)) {
        await enviar(formatarAviso('ajuste_sem_mudanca', { codigo }), { conversaId: id });
        return;
      }

      const workflowsBrutos = await deps.calcularWorkflowsAfetados(conversa.base, commitNovo);
      const workflows = Array.isArray(workflowsBrutos)
        ? workflowsBrutos.filter((w) => typeof w === 'string' && w)
        : [];
      // Commit que não toca workflow não se publica: a correção atual continua valendo.
      if (workflows.length === 0) {
        await enviar(formatarAviso('ajuste_sem_mudanca', { codigo }), { conversaId: id });
        return;
      }
      const nova = atualizar((e) => {
        const atual = codigo ? e.correcoes.find((c) => c.codigo === codigo) : null;
        if (atual?.desatualizarAoFim) return null;
        const criada = est.criarCorrecao(e, {
          assinatura: conversa.assinatura ?? correcaoAtual?.assinatura ?? null,
          tenant: conversa.tenant,
          branch: conversa.branch,
          base: conversa.base,
          commit: commitNovo,
          workflows,
          agora: agora(),
          gerarCodigo: deps.gerarCodigo || est.gerarCodigo,
        });
        if (codigo) est.encerrarAjuste(e, { codigo, codigoNovo: criada.codigo });
        est.trocarCodigoConversa(e, { id, codigo: criada.codigo });
        return criada;
      });
      if (!nova) {
        // Desatualizada entre o fim do claude e a criação: o finally a encerra como desatualizada.
        await enviar(TEXTO_DESATUALIZADA, { conversaId: id });
        return;
      }
      concluido = true;
      const texto = formatarMensagem({ relatorio, correcao: nova, custoUsd: resultado.custoUsd, pedidoPor: pedido.autorNome });
      await enviar(texto, { conversaId: id });
    } catch (erro) {
      aoLog(`[conversa] ajuste falhou: ${ocultarSegredos(String(erro?.message || erro), segredos)}`);
      await enviar(formatarAviso('ajuste_falhou', { codigo, motivo: 'falha' }), { conversaId: id });
    } finally {
      if (!concluido) liberarCorrecao(codigo);
    }
  }

  // Próximo lote da fila: um ajuste pendente, ou todas as mensagens acumuladas até ele.
  function proximoLote(mem) {
    if (mem.fila.length === 0) return null;
    if (mem.fila[0].tipo === 'ajuste') return mem.fila.shift();
    const mensagens = [];
    while (mem.fila.length > 0 && mem.fila[0].tipo === 'msg') mensagens.push(mem.fila.shift().m);
    return { tipo: 'msgs', mensagens };
  }

  async function ciclo(id, primeiro, avisoInicial) {
    const mem = obterMemoria(id);
    let lote = primeiro || proximoLote(mem);
    let aviso = avisoInicial;
    try {
      while (lote) {
        mem.ocupada = { modo: lote.tipo === 'ajuste' ? 'ajuste' : 'pergunta', controller: new AbortController() };
        if (lote.tipo === 'ajuste') await ajustar(id, mem, lote);
        else await responder(id, lote.mensagens, mem, aviso);
        aviso = null;
        lote = proximoLote(mem);
      }
    } finally {
      mem.ocupada = null;
      soltarMemoriaSeOciosa(id);
    }
  }

  function iniciarCiclo(id, primeiro, avisoInicial) {
    const mem = obterMemoria(id);
    mem.ocupada = { modo: 'pergunta', controller: new AbortController() };
    rodar(() => ciclo(id, primeiro, avisoInicial));
  }

  async function paralela(id, m) {
    const mem = obterMemoria(id);
    const controller = new AbortController();
    mem.paralelas += 1;
    mem.controllersParalelas.add(controller);
    try {
      const conversa = lerConversa(id);
      const resposta = await perguntar(id, conversa, {
        modo: 'paralela',
        prioridade: 'alta',
        mensagens: [mensagemDaEquipe(m)],
        signal: controller.signal,
        m,
        avisoInicial: m,
        consumirResumos: false,
      });
      // Depois de um `parar`, nem a resposta nem um pedido de ajuste da paralela seguem.
      if (!resposta || controller.signal.aborted) return;
      await enviarResposta(resposta.resposta, m, id, PREFIXO_PARALELA);
      atualizar((e) => est.adicionarResumoParalelo(e, {
        id, autor: m.autor.nome, pergunta: m.texto, resposta: resposta.resposta,
      }));
      if (resposta.acao === 'ajustar' && conversa.tipo === 'caso' && !controller.signal.aborted) {
        // Um ajuste de cada vez: este entra depois do atual.
        mem.fila.push({ tipo: 'ajuste', instrucao: resposta.instrucao_ajuste, autorNome: m.autor.nome, mensagens: [], m });
        if (!mem.ocupada) iniciarCiclo(id, null, null);
      }
    } finally {
      mem.paralelas -= 1;
      mem.controllersParalelas.delete(controller);
      soltarMemoriaSeOciosa(id);
    }
  }

  // Qual conversa a mensagem continua; null quando não é com o robô.
  function rotear(m, instante) {
    const estado = lerEstado();
    if (m.citadaId) {
      const conversa = est.buscarConversaPorMensagem(estado, m.citadaId);
      if (conversa) return { id: conversa.id, conversa, estado, citaRobo: true };
    }
    // Avisos não têm conversa própria: quem responde a um deles cai na geral, como quem menciona.
    const citaRobo = Boolean(m.citadaId) && (m.citaRobo === true || est.ehMensagemDoRobo(estado, m.citadaId));
    if (m.mencionaRobo || citaRobo) {
      const id = `geral:${diaLocal(instante)}`;
      return { id, conversa: estado.conversas[id] || null, estado, citaRobo };
    }
    return null;
  }

  function motivoEncerrada({ conversa, estado }, instante) {
    if (!conversa) return null;
    if (conversa.encerrada === 'desatualizada') return TEXTO_DESATUALIZADA;
    const correcao = conversa.codigo ? estado.correcoes.find((c) => c.codigo === conversa.codigo) : null;
    if (correcao?.status === 'desatualizada') return TEXTO_DESATUALIZADA;
    const ociosa = instante.getTime() - new Date(conversa.ultimaEm).getTime() >= JANELA_24H_MS;
    if (conversa.encerrada || ociosa || STATUS_CORRECAO_ENCERRADA.has(correcao?.status)) return TEXTO_VENCIDA;
    return null;
  }

  async function tratar(recebida) {
    const instante = agora();
    const rota = rotear(recebida, instante);
    if (!rota) {
      aoLog('[conversa] mensagem ignorada: responde a uma mensagem que não é do robô');
      return;
    }
    const { id } = rota;
    const m = { ...recebida, citaRobo: rota.citaRobo };

    const encerrada = motivoEncerrada(rota, instante);
    if (encerrada) {
      await enviar(encerrada, { citar: citacao(m) });
      return;
    }

    const mem = obterMemoria(id);
    if (REGEX_PARAR.test(String(m.texto).trim())) {
      if (mem.ocupada || mem.controllersParalelas.size > 0) {
        // Para o que roda (inclusive paralelas) e os ajustes que esperavam; mensagens anotadas seguem.
        mem.fila = mem.fila.filter((item) => item.tipo !== 'ajuste');
        mem.ocupada?.controller.abort();
        for (const controller of mem.controllersParalelas) controller.abort();
        await enviar(TEXTO_PAREI, { citar: citacao(m), conversaId: id });
      } else {
        soltarMemoriaSeOciosa(id);
        await enviar(TEXTO_NADA_RODANDO, { citar: citacao(m), conversaId: id });
      }
      return;
    }

    if (mem.ocupada?.modo === 'ajuste') {
      rodar(() => paralela(id, m));
      return;
    }
    if (mem.ocupada) {
      mem.fila.push({ tipo: 'msg', m });
      await enviar(textoAnotado(m.autor.nome), { citar: citacao(m), conversaId: id });
      return;
    }
    iniciarCiclo(id, { tipo: 'msgs', mensagens: [m] }, m);
  }

  async function receber(m) {
    if (!m || m.tipo !== 'conversa' || !m.autor || typeof m.texto !== 'string') return;
    comecar();
    try {
      await tratar(m);
    } catch (erro) {
      aoLog(`[conversa] erro ao receber: ${ocultarSegredos(String(erro?.message || erro), segredos)}`);
    } finally {
      terminar();
    }
  }

  return { receber, aguardarOcioso };
}

module.exports = { criarConversador, diaLocal };
