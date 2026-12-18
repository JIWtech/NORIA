'use strict';

// Conversa da IA com a equipe no grupo. Cada conversa (de um caso, ou a geral do dia) tem
// em memória a execução em andamento e a fila de mensagens; o estado persistente passa
// sempre por atualizarEstado. Publicar nunca acontece aqui: só pelo `publicar CÓDIGO`.

const {
  mascarar,
  aceitarRelatorio,
  formatarAviso: formatarAvisoPadrao,
  formatarMensagem: formatarMensagemPadrao,
} = require('./relatorio.cjs');
const { ocultarSegredos } = require('./sanitizar.cjs');
const { validarRespostaConversa } = require('./conversa_claude.cjs');
const { criarExecucaoConversa } = require('./execucao_conversa.cjs');
const {
  deveCriarCorrecao: deveCriarCorrecaoPadrao, normalizarWorkflows, mensagemDoCommit, lerCotacao,
} = require('./caso.cjs');
const { abrirMensagem, fecharMensagens } = require('./mensagens_abertas.cjs');
const { nomeDoCliente } = require('./linguagem.cjs');
const { motivoDoErro } = require('./falhas_claude.cjs');
const episodios = require('./episodios.cjs');

const TEXTO_VENDO = '🔎 vendo…';
const TEXTO_PAREI = '⏹️ parei.';
const TEXTO_NADA_RODANDO = 'Nada rodando agora.';
const PREFIXO_PARALELA = '(enquanto ajusto) ';
const TEXTO_VENCIDA = 'Essa conversa já encerrou. Pra continuar o assunto, é só me mencionar no grupo.';
const TEXTO_DESATUALIZADA =
  'Outra correção entrou no ar e mexeu na mesma parte desse caso. Vou analisar de novo em cima da versão nova e mando outro código.';
const REGEX_PARAR = /^(parar|para|cancela)[\s.!?…]*$/i;
const JANELA_24H_MS = 24 * 60 * 60 * 1000;
const FUSO_MS = -3 * 60 * 60 * 1000;
const HORAS_RETRATO_PADRAO = 24;
const STATUS_CORRECAO_ENCERRADA = new Set(['publicada', 'recusada', 'substituida', 'vencida']);

function textoAnotado(nome) {
  return `📝 anotado, ${nome}. Entra quando eu terminar.`;
}

function textoNaoAjustavel(codigo) {
  return `✋ Não dá mais pra ajustar a correção ${codigo}: ela já foi decidida ou está sendo publicada agora.`;
}

function textoClienteDesconhecido(slug) {
  return `🤔 Não achei nenhum cliente chamado "${nomeDoCliente(slug)}". Como é o nome dele no painel?`;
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
  const segredos = Array.isArray(deps.segredos) ? deps.segredos : [];
  const aoLog = typeof deps.aoLog === 'function' ? (msg) => deps.aoLog(ocultarSegredos(msg, segredos)) : () => {};
  const formatarAviso = deps.formatarAviso || formatarAvisoPadrao;
  const formatarMensagem = deps.formatarMensagem || formatarMensagemPadrao;
  const deveCriarCorrecao = deps.deveCriarCorrecao || deveCriarCorrecaoPadrao;
  const tetoConversaUsd = deps.tetoConversaUsd ?? 1;
  const tetoAjusteUsd = deps.tetoAjusteUsd ?? 5;

  // id da conversa -> { ocupada: null | { modo, controller }, fila: [], paralelas: n }
  const memoria = new Map();
  let ativos = 0;
  const aguardando = [];

  const atualizar = (fn) => est.atualizarEstado(deps.estadoArquivo, fn);
  const lerEstado = () => est.carregarEstado(deps.estadoArquivo);
  const lerConversa = (id) => lerEstado().conversas[id] || null;
  const lerCorrecao = (codigo) => (codigo ? lerEstado().correcoes.find((c) => c.codigo === codigo) || null : null);
  const execucao = criarExecucaoConversa({ deps, atualizar, agora, aoLog });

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
      .catch((erro) => aoLog(`[conversa] erro inesperado: ${erro?.message || erro}`))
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

  // Para o que é secundário a uma mensagem: falhar aqui não pode virar "não consegui responder".
  function tentarAtualizar(descricao, fn) {
    try {
      atualizar(fn);
    } catch (erro) {
      aoLog(`[conversa] aviso: ${descricao}: ${erro?.message || erro}`);
    }
  }

  // Envia ao grupo citando `m` e liga a mensagem à conversa: quem responder a ela continua a mesma conversa.
  async function enviar(texto, { m, conversaId, efemera } = {}) {
    const enviado = await deps.whatsapp.enviarTexto(deps.grupoJid, texto, {
      ...(m ? { citar: { id: m.msgId, texto: m.texto } } : {}),
      ...(conversaId ? { conversaId } : {}),
      ...(efemera ? { efemera } : {}),
    });
    const msgId = typeof enviado?.id === 'string' ? enviado.id : '';
    if (msgId && conversaId) {
      tentarAtualizar('envio sem conversa', (e) => {
        if (e.conversas[conversaId]) est.vincularMensagemRobo(e, { msgId, conversaId, agora: agora() });
      });
    }
  }

  function nomesClientes() {
    try {
      return lerEstado().nomesTenants || {};
    } catch {
      return {};
    }
  }

  function avisar(tipo, dados, envio) {
    return enviar(formatarAviso(tipo, { agora: agora(), nomesClientes: nomesClientes(), ...dados }), envio);
  }

  function enviarResposta(texto, m, conversaId, prefixo = '') {
    const limpo = mascarar(ocultarSegredos(String(texto), segredos));
    return enviar(`${prefixo}${limpo}`, { m, conversaId });
  }

  function marcarRespondidas(mensagens) {
    tentarAtualizar('mensagens respondidas', (e) => fecharMensagens(e, mensagens.map((m) => m.msgId)));
  }

  // Uma vez por dia de gasto: repetir a cada pergunta só encheria o grupo.
  async function avisarTeto(m, conversaId) {
    const instante = agora();
    const chave = `teto_conversa:${instante.toISOString().slice(0, 10)}`;
    if (!atualizar((e) => episodios.podeAvisar(e, chave, instante))) return;
    await avisar('teto_conversa', { volta: episodios.proximaViradaDoTeto(instante) }, { m, conversaId });
  }

  function registrarFalha(oQue, { motivo, detalhe }) {
    aoLog(`[conversa] ${oQue} não terminou: ${motivo}${detalhe ? ` — ${detalhe}` : ''}`);
  }

  // Cancelada não precisa de explicação: quem mandou parar já recebeu o "parei".
  async function explicarFalha(resultado, m, conversaId) {
    const motivo = resultado?.motivo || 'falha';
    if (motivo === 'cancelado') return;
    registrarFalha('resposta', { motivo, detalhe: resultado?.detalhe });
    if (motivo === 'teto') await avisarTeto(m, conversaId);
    else await avisar('conversa_falhou', { motivo, volta: resultado?.voltaEm }, { m, conversaId });
  }

  // Erro que ninguém previu: o motivo vai para o log e a pessoa recebe uma resposta assim mesmo.
  async function explicarErro(erro, m, conversaId) {
    const detalhe = String(erro?.message || erro);
    aoLog(`[conversa] erro inesperado: ${detalhe}`);
    try {
      await avisar('conversa_falhou', { motivo: motivoDoErro(detalhe) }, { m, conversaId });
    } catch (erroAviso) {
      aoLog(`[conversa] não consegui avisar do erro: ${erroAviso?.message || erroAviso}`);
    }
  }

  function guardarSessao(id, sessionId) {
    atualizar((e) => est.tocarConversa(e, { id, agora: agora(), sessionId }));
  }

  // Um de três: { retrato }, { resposta } já pronta (cliente que não existe) ou { falha }.
  async function obterRetrato({ tenant, periodo_horas: periodoHoras }) {
    try {
      return { retrato: await deps.montarRetrato({ slug: tenant, periodoHoras: periodoHoras ?? HORAS_RETRATO_PADRAO }) };
    } catch (erro) {
      if (erro?.code === 'TENANT_DESCONHECIDO') {
        return { resposta: { resposta: textoClienteDesconhecido(tenant), acao: 'nenhuma' } };
      }
      return { falha: { motivo: 'retrato', detalhe: erro?.message || String(erro) } };
    }
  }

  // Pergunta (ou paralela) com o pedido de retrato tratado uma vez: devolve a resposta final ou null.
  async function perguntar(id, conversa, { modo, mensagens, signal, m, avisoInicial, consumirResumos }) {
    const chamar = async (params) => {
      const resultado = await execucao.chamar(conversa, {
        modo, prioridade: 'alta', tetoUsd: tetoConversaUsd, signal, validar: validarRespostaConversa, ...params,
      });
      if (resultado?.ok !== true) {
        await explicarFalha(resultado, m, id);
        return null;
      }
      if (modo === 'pergunta') guardarSessao(id, resultado.sessionId);
      return resultado;
    };

    const primeira = await chamar({
      sessionId: conversa.sessionId,
      mensagens,
      consumirResumos,
      // Na conversa geral, "desconsidera" pode se referir a um aviso que ninguém citou.
      avisosRecentes: conversa.tipo === 'geral' ? est.listarAvisosRecentes(lerEstado(), agora()) : [],
      aoComecar: avisoInicial
        ? () => enviar(TEXTO_VENDO, { m: avisoInicial, conversaId: id, efemera: true })
        : null,
    });
    if (!primeira || primeira.relatorio.acao !== 'precisa_retrato') return primeira?.relatorio ?? null;

    const { retrato, resposta, falha } = await obterRetrato(primeira.relatorio);
    if (resposta) return resposta;
    if (falha) {
      await explicarFalha(falha, m, id);
      return null;
    }
    const segunda = await chamar({ sessionId: primeira.sessionId || conversa.sessionId, mensagens: [], retrato });
    if (!segunda) return null;
    // Um segundo pedido de retrato não gera outro: vale como resposta final.
    return segunda.relatorio.acao === 'precisa_retrato'
      ? { ...segunda.relatorio, acao: 'nenhuma' }
      : segunda.relatorio;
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
      mensagens: mensagens.map(mensagemDaEquipe),
      signal: mem.ocupada.controller.signal,
      m: ultima,
      avisoInicial,
      consumirResumos: true,
    });
    if (!resposta) return;
    await enviarResposta(resposta.resposta, ultima, id);
    // Ajuste só existe na conversa de um caso; na geral a resposta basta.
    if (resposta.acao !== 'ajustar' || conversa.tipo !== 'caso') return;
    // Daqui em diante, um reinício é contado como ajuste interrompido.
    marcarRespondidas(mensagens);
    await ajustar(id, mem, {
      instrucao: resposta.instrucao_ajuste, autorNome: ultima.autor.nome, mensagens: [], m: ultima,
    });
  }

  function liberarCorrecao(codigo) {
    if (codigo) tentarAtualizar(`ao liberar ${codigo}`, (e) => est.encerrarAjuste(e, { codigo, codigoNovo: null }));
  }

  // Troca a correção antiga pela ajustada, ou devolve null se ela ficou desatualizada no meio tempo.
  function trocarCorrecao(e, { id, conversa, relatorio, commit, workflows, assinatura }) {
    const { codigo } = conversa;
    if (codigo && e.correcoes.find((c) => c.codigo === codigo)?.desatualizarAoFim) return null;
    const nova = est.criarCorrecao(e, {
      assinatura,
      tenant: conversa.tenant,
      branch: conversa.branch,
      base: conversa.base,
      commit,
      workflows,
      agora: agora(),
      gerarCodigo: deps.gerarCodigo || est.gerarCodigo,
    });
    if (codigo) est.encerrarAjuste(e, { codigo, codigoNovo: nova.codigo });
    est.trocarCodigoConversa(e, { id, codigo: nova.codigo });
    e.conversas[id].relatorio = relatorio;
    return nova;
  }

  // Confere o que o ajuste produziu e manda o código novo. Devolve true só quando a correção foi trocada.
  async function entregarAjuste(id, conversa, pedido, { relatorio, custoUsd, plano }) {
    const { codigo } = conversa;
    const atual = lerCorrecao(codigo);
    // Outra correção do mesmo workflow foi publicada durante o ajuste: nada de correção nova.
    if (atual?.desatualizarAoFim) {
      await enviar(TEXTO_DESATUALIZADA, { conversaId: id });
      return false;
    }
    if (relatorio.branch && relatorio.branch !== conversa.branch) {
      await avisar('ajuste_falhou', { codigo, motivo: 'branch_divergente' }, { conversaId: id });
      return false;
    }

    const aprovado = deveCriarCorrecao(relatorio);
    // O investigador não grava no repositório: com o ajuste aprovado, o vigia faz o commit e confere o diff.
    let commit;
    try {
      commit = await deps.resolverCommit(conversa.branch, aprovado
        ? { mensagem: mensagemDoCommit(relatorio, conversa.tenant), base: conversa.base }
        : {});
    } catch (erro) {
      if (motivoDoErro(erro?.message) !== 'recusada') throw erro;
      await avisar('ajuste_falhou', { codigo, motivo: 'recusada' }, { conversaId: id });
      return false;
    }
    const mudou = commit !== (atual?.commit || conversa.base);
    // Commit que não toca workflow não se publica: a correção atual continua valendo.
    const workflows = mudou && aprovado
      ? normalizarWorkflows(await deps.calcularWorkflowsAfetados(conversa.base, commit))
      : [];
    if (workflows.length === 0) {
      await avisar('ajuste_sem_mudanca', {
        codigo, descartado: mudou && !aprovado, explicacao: relatorio.pergunta || relatorio.causa,
      }, { conversaId: id });
      return false;
    }

    const assinatura = conversa.assinatura ?? atual?.assinatura ?? null;
    const nova = atualizar((e) => trocarCorrecao(e, { id, conversa, relatorio, commit, workflows, assinatura }));
    if (!nova) {
      await enviar(TEXTO_DESATUALIZADA, { conversaId: id });
      return false;
    }
    // O custo do ajuste já foi gravado no estado pela execução da conversa.
    const custo = {
      cotacao: await lerCotacao(deps),
      tetoDiaUsd: deps.tetoDiaUsd ?? null,
      gastoHojeUsd: est.custoDoDia(lerEstado(), agora()),
      plano: plano ?? null,
    };
    await enviar(formatarMensagem({
      relatorio, correcao: nova, custoUsd, custo, pedidoPor: pedido.autorNome, nomes: nomesClientes(), agora: agora(),
    }), { conversaId: id });
    return true;
  }

  async function ajustar(id, mem, pedido) {
    const controller = new AbortController();
    mem.ocupada = { modo: 'ajuste', controller };
    const conversa = lerConversa(id);
    const { codigo } = conversa;
    if (codigo && !atualizar((e) => est.iniciarAjuste(e, { codigo, agora: agora() })).ok) {
      await enviar(textoNaoAjustavel(codigo), { m: pedido.m, conversaId: id });
      return;
    }

    let trocada = false;
    try {
      const resultado = await execucao.chamar(conversa, {
        modo: 'ajuste',
        prioridade: 'normal',
        tetoUsd: tetoAjusteUsd,
        signal: controller.signal,
        validar: aceitarRelatorio,
        sessionId: conversa.sessionId,
        mensagens: pedido.mensagens,
        instrucaoAjuste: pedido.instrucao,
        pedidoPor: pedido.autorNome,
        consumirResumos: true,
      });
      if (controller.signal.aborted || resultado?.motivo === 'cancelado') return;
      if (resultado?.ok !== true) {
        const motivo = resultado?.motivo || 'falha';
        registrarFalha('ajuste', { motivo, detalhe: resultado?.detalhe });
        await avisar('ajuste_falhou', { codigo, motivo, volta: resultado?.voltaEm }, { conversaId: id });
        return;
      }
      guardarSessao(id, resultado.sessionId);
      trocada = await entregarAjuste(id, conversa, pedido, resultado);
    } catch (erro) {
      const detalhe = String(erro?.message || erro);
      const motivo = motivoDoErro(detalhe);
      registrarFalha('ajuste', { motivo, detalhe });
      await avisar('ajuste_falhou', { codigo, motivo }, { conversaId: id });
    } finally {
      if (!trocada) liberarCorrecao(codigo);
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

  // Nenhum erro deixa a pessoa sem resposta nem derruba as mensagens que esperam.
  async function atenderLote(id, mem, lote, avisoInicial) {
    const ehAjuste = lote.tipo === 'ajuste';
    const mensagens = ehAjuste ? [lote.m] : lote.mensagens;
    mem.ocupada = { modo: ehAjuste ? 'ajuste' : 'pergunta', controller: new AbortController() };
    try {
      if (ehAjuste) await ajustar(id, mem, lote);
      else await responder(id, mensagens, mem, avisoInicial);
    } catch (erro) {
      await explicarErro(erro, mensagens[mensagens.length - 1], id);
    } finally {
      marcarRespondidas(mensagens);
    }
  }

  async function ciclo(id, primeiro, avisoInicial) {
    const mem = obterMemoria(id);
    let lote = primeiro || proximoLote(mem);
    let aviso = avisoInicial;
    try {
      while (lote) {
        await atenderLote(id, mem, lote, aviso);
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

  async function responderEmParalelo(id, m, mem, signal) {
    const conversa = lerConversa(id);
    const resposta = await perguntar(id, conversa, {
      modo: 'paralela', mensagens: [mensagemDaEquipe(m)], signal, m, avisoInicial: m, consumirResumos: false,
    });
    // Depois de um `parar`, nem a resposta nem um pedido de ajuste da paralela seguem.
    if (!resposta || signal.aborted) return;
    await enviarResposta(resposta.resposta, m, id, PREFIXO_PARALELA);
    atualizar((e) => est.adicionarResumoParalelo(e, {
      id, autor: m.autor.nome, pergunta: m.texto, resposta: resposta.resposta,
    }));
    if (resposta.acao === 'ajustar' && conversa.tipo === 'caso' && !signal.aborted) {
      // Um ajuste de cada vez: este entra depois do atual.
      mem.fila.push({ tipo: 'ajuste', instrucao: resposta.instrucao_ajuste, autorNome: m.autor.nome, mensagens: [], m });
      if (!mem.ocupada) iniciarCiclo(id, null, null);
    }
  }

  async function paralela(id, m) {
    const mem = obterMemoria(id);
    const controller = new AbortController();
    mem.paralelas += 1;
    mem.controllersParalelas.add(controller);
    try {
      await responderEmParalelo(id, m, mem, controller.signal);
    } catch (erro) {
      await explicarErro(erro, m, id);
    } finally {
      marcarRespondidas([m]);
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

  async function pararTudo(id, mem, m) {
    if (!mem.ocupada && mem.controllersParalelas.size === 0) {
      soltarMemoriaSeOciosa(id);
      await enviar(TEXTO_NADA_RODANDO, { m, conversaId: id, efemera: true });
      return;
    }
    // Para o que roda (inclusive paralelas) e os ajustes que esperavam; mensagens anotadas seguem.
    mem.fila = mem.fila.filter((item) => item.tipo !== 'ajuste');
    mem.ocupada?.controller.abort();
    for (const controller of mem.controllersParalelas) controller.abort();
    await enviar(TEXTO_PAREI, { m, conversaId: id, efemera: true });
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
      await enviar(encerrada, { m });
      return;
    }

    const mem = obterMemoria(id);
    if (REGEX_PARAR.test(String(m.texto).trim())) {
      await pararTudo(id, mem, m);
      return;
    }

    // Se o serviço cair antes da resposta, na subida ele pede para mandarem de novo.
    tentarAtualizar('mensagem em aberto', (e) => abrirMensagem(e, { msgId: m.msgId, texto: m.texto, agora: instante }));
    if (mem.ocupada?.modo === 'ajuste') {
      rodar(() => paralela(id, m));
      return;
    }
    if (mem.ocupada) {
      mem.fila.push({ tipo: 'msg', m });
      await enviar(textoAnotado(m.autor.nome), { m, conversaId: id, efemera: true });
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
      // Sem saber com quem era a mensagem, só responde a quem chamou o robô de forma explícita.
      if (m.mencionaRobo || m.citaRobo) await explicarErro(erro, m);
      else aoLog(`[conversa] erro ao receber: ${erro?.message || erro}`);
    } finally {
      terminar();
    }
  }

  return { receber, aguardarOcioso };
}

module.exports = { criarConversador, diaLocal };
