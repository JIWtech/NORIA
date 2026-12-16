'use strict';
// Estado local do vigia (JSON com gravação atômica) e ciclo de vida dos códigos de aprovação.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const JANELA_24H_MS = 24 * 60 * 60 * 1000;
const ALFABETO_CODIGO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
const TAMANHO_CODIGO = 4;
const MAX_TENTATIVAS_CODIGO = 1000;
const MAX_TENTATIVAS_TRAVA = 40;
const ATRASO_TRAVA_MS = 25;
const MAX_EXEMPLOS_PENDENTES = 3;
// Status em que o código já foi consumido.
const STATUS_USADOS = new Set(['aprovada', 'publicada', 'falhou', 'recusada']);

const REGEX_SHA = /^[0-9a-f]{40}$/;
const RETENCAO_MENSAGENS_MS = 7 * JANELA_24H_MS;
const JANELA_AVISOS_MS = JANELA_24H_MS;
const MAX_AVISOS_RECENTES = 3;
const MAX_TEXTO_AVISO = 500;
// Status da correção que encerram a conversa do caso na limpeza.
const STATUS_FIM_CONVERSA = new Set(['publicada', 'recusada', 'substituida', 'desatualizada', 'vencida']);

function estadoVazio() {
  return { pontoControle: null, assinaturas: {}, correcoes: [], conversas: {}, mensagensRobo: {} };
}

// Estados gravados antes da conversa não têm estas chaves.
function completarEstado(dados) {
  if (!ehObjetoPlano(dados.conversas)) dados.conversas = {};
  if (!ehObjetoPlano(dados.mensagensRobo)) dados.mensagensRobo = {};
  return dados;
}

function ehObjetoPlano(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function validarData(agora, nome = 'agora') {
  if (!(agora instanceof Date) || Number.isNaN(agora.getTime())) {
    throw new TypeError(`${nome} deve ser uma instância válida de Date`);
  }
}

function validarEstado(dados) {
  const pontoValido = dados && (dados.pontoControle === null || typeof dados.pontoControle === 'string');
  const custosValidos = dados && (dados.custosPorDia === undefined || ehObjetoPlano(dados.custosPorDia));
  if (
    !ehObjetoPlano(dados) ||
    !pontoValido ||
    !ehObjetoPlano(dados.assinaturas) ||
    !Array.isArray(dados.correcoes) ||
    !custosValidos
  ) {
    throw new Error('Estado local inválido: estrutura inesperada');
  }
}

function normalizarCodigo(codigo) {
  return String(codigo || '').trim().toUpperCase();
}

function buscarCorrecaoPorCodigo(estado, codigoNormalizado) {
  return estado.correcoes.find((c) => normalizarCodigo(c.codigo) === codigoNormalizado);
}

function chaveAssinatura(tenant, assinatura) {
  return `${tenant}::${assinatura}`;
}

function chaveDiaUtc(agora) {
  validarData(agora);
  return agora.toISOString().slice(0, 10);
}

function normalizarDataIso(valor, padraoIso) {
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    return valor.toISOString();
  }
  if (typeof valor === 'string' && valor.trim()) {
    const data = new Date(valor);
    if (!Number.isNaN(data.getTime())) return data.toISOString();
  }
  return padraoIso;
}

function clonarExemploSeguro(exemplo) {
  if (exemplo === null || exemplo === undefined) return exemplo;
  return JSON.parse(JSON.stringify(exemplo));
}

function mesclarExemplos(existentes, novos, limite = MAX_EXEMPLOS_PENDENTES) {
  const resultado = [];
  if (Array.isArray(existentes)) {
    for (const item of existentes) {
      if (resultado.length >= limite) break;
      resultado.push(clonarExemploSeguro(item));
    }
  }
  if (Array.isArray(novos)) {
    for (const item of novos) {
      if (resultado.length >= limite) break;
      resultado.push(clonarExemploSeguro(item));
    }
  }
  return resultado;
}

function assinaturaNaJanela(registro, agora) {
  if (!registro || !registro.vistaEm) return false;
  const vistaMs = new Date(registro.vistaEm).getTime();
  if (Number.isNaN(vistaMs)) return false;
  return agora.getTime() - vistaMs < JANELA_24H_MS;
}

function verificarProcessoVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (erro) {
    // EPERM indica processo existente pertencente a outro usuário.
    return Boolean(erro && erro.code === 'EPERM');
  }
}

function esperarSync(ms) {
  if (ms <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function lerPidDaTrava(conteudo) {
  const texto = String(conteudo || '').trim();
  if (!texto) return null;
  let valor = texto;
  if (texto.startsWith('{')) {
    try {
      valor = JSON.parse(texto).pid;
    } catch {
      return null;
    }
  }
  const pid = Number(valor);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function removerSeExistir(fsImpl, caminho) {
  try {
    fsImpl.unlinkSync(caminho);
  } catch (erro) {
    if (!erro || erro.code !== 'ENOENT') throw erro;
  }
}

function adquirirTravaCurta(
  travaArquivo,
  { fsImpl, pid, processoVivo, maxTentativas, atrasoMs, esperar },
) {
  fsImpl.mkdirSync(path.dirname(travaArquivo), { recursive: true });
  let viuInvalida = false;
  let tentativa = 0;
  let ciclos = 0;
  const limiteCiclos = Math.max(1, maxTentativas) * 3;

  while (tentativa < maxTentativas && ciclos < limiteCiclos) {
    ciclos += 1;
    try {
      // flag 'wx' abre com O_CREAT | O_EXCL para garantir posse exclusiva da trava.
      fsImpl.writeFileSync(travaArquivo, `${pid}\n`, { flag: 'wx', encoding: 'utf8' });
      return () => removerSeExistir(fsImpl, travaArquivo);
    } catch (erro) {
      if (!erro || erro.code !== 'EEXIST') throw erro;
    }

    let bruto;
    try {
      bruto = fsImpl.readFileSync(travaArquivo, 'utf8');
    } catch (erro) {
      // A trava foi liberada entre o wx e a leitura; tenta adquirir imediatamente.
      if (erro && erro.code === 'ENOENT') continue;
      throw erro;
    }

    const pidTrava = lerPidDaTrava(bruto);
    if (pidTrava !== null && !processoVivo(pidTrava)) {
      removerSeExistir(fsImpl, travaArquivo);
      continue;
    }
    if (pidTrava === null && viuInvalida) {
      removerSeExistir(fsImpl, travaArquivo);
      viuInvalida = false;
      continue;
    }
    if (pidTrava === null) viuInvalida = true;

    tentativa += 1;
    if (tentativa < maxTentativas) {
      esperar(atrasoMs);
    }
  }

  throw new Error(`Não foi possível adquirir a trava do estado local (${path.basename(travaArquivo)})`);
}

function estaVencida(correcao, agora) {
  return agora.getTime() - new Date(correcao.criadaEm).getTime() >= JANELA_24H_MS;
}

function expirarPendentesVencidas(correcoes, agora) {
  for (const correcao of correcoes) {
    if (correcao.status === 'pendente' && estaVencida(correcao, agora)) {
      correcao.status = 'vencida';
      correcao.decididaEm = agora.toISOString();
    }
  }
}

function encontrarPendenteMaisAntiga(correcoes) {
  let maisAntiga = null;
  let menorTempo = Infinity;
  for (const correcao of correcoes) {
    // Correção em ajuste segura a fila: nenhuma mais nova passa na frente.
    if (correcao.status !== 'pendente' && correcao.status !== 'em_ajuste') continue;
    const tempo = new Date(correcao.criadaEm).getTime();
    if (tempo < menorTempo) {
      menorTempo = tempo;
      maisAntiga = correcao;
    }
  }
  return maisAntiga;
}

function carregarEstado(arquivo, { fsImpl = fs } = {}) {
  let bruto;
  try {
    bruto = fsImpl.readFileSync(arquivo, 'utf8');
  } catch (erro) {
    if (erro && erro.code === 'ENOENT') {
      return estadoVazio();
    }
    throw erro;
  }

  let dados;
  try {
    dados = JSON.parse(bruto);
  } catch {
    throw new Error(`Estado local corrompido em ${path.basename(arquivo)}`);
  }

  validarEstado(dados);
  return completarEstado(dados);
}

function salvarEstado(arquivo, estado, { fsImpl = fs } = {}) {
  validarEstado(estado);
  const diretorio = path.dirname(arquivo);
  fsImpl.mkdirSync(diretorio, { recursive: true });

  // Arquivo temporário no mesmo diretório garante rename atômico no mesmo sistema de arquivos.
  const sufixo = crypto.randomBytes(6).toString('hex');
  const temporario = path.join(diretorio, `.${path.basename(arquivo)}.${process.pid}.${sufixo}.tmp`);
  const conteudo = `${JSON.stringify(estado, null, 2)}\n`;

  try {
    // flush: sem ele, uma queda do servidor logo após o rename pode deixar o arquivo vazio.
    fsImpl.writeFileSync(temporario, conteudo, { encoding: 'utf8', flush: true });
    fsImpl.renameSync(temporario, arquivo);
  } catch (erro) {
    try {
      fsImpl.unlinkSync(temporario);
    } catch {
      // Ignora erro na limpeza do arquivo temporário para preservar o erro original.
    }
    throw erro;
  }
}

// Lê, aplica mutação síncrona e salva o estado sob trava curta de arquivo (O_EXCL).
function atualizarEstado(
  arquivo,
  fn,
  {
    travaArquivo = `${arquivo}.lock`,
    fsImpl = fs,
    pid = process.pid,
    processoVivo = verificarProcessoVivo,
    maxTentativas = MAX_TENTATIVAS_TRAVA,
    atrasoMs = ATRASO_TRAVA_MS,
    esperar = esperarSync,
  } = {},
) {
  if (typeof fn !== 'function') {
    throw new TypeError('fn deve ser uma função');
  }
  const liberar = adquirirTravaCurta(travaArquivo, {
    fsImpl,
    pid,
    processoVivo,
    maxTentativas,
    atrasoMs,
    esperar,
  });
  try {
    const estado = carregarEstado(arquivo, { fsImpl });
    const resultado = fn(estado);
    if (resultado && typeof resultado.then === 'function') {
      throw new TypeError('atualizarEstado aceita apenas função síncrona');
    }
    salvarEstado(arquivo, estado, { fsImpl });
    return resultado;
  } finally {
    liberar();
  }
}

function gerarCodigo(existentes = new Set(), { sortearIndice = (max) => crypto.randomInt(0, max) } = {}) {
  for (let tentativa = 0; tentativa < MAX_TENTATIVAS_CODIGO; tentativa += 1) {
    let codigo = '';
    for (let i = 0; i < TAMANHO_CODIGO; i += 1) {
      codigo += ALFABETO_CODIGO[sortearIndice(ALFABETO_CODIGO.length)];
    }
    if (!existentes.has(codigo)) {
      return codigo;
    }
  }
  throw new Error('Não foi possível gerar um código de aprovação único');
}

function avaliarAssinatura(estado, { assinatura, tenant, ocorrencias, agora, exemplos, ultimo }) {
  validarData(agora);
  const agoraIso = agora.toISOString();
  const ultimaIso = normalizarDataIso(ultimo, agoraIso);
  const chave = chaveAssinatura(tenant, assinatura);
  const quantidade = Number.isFinite(ocorrencias) ? ocorrencias : 0;
  const atual = estado.assinaturas[chave];

  // A janela de 24 h conta a partir de vistaEm, gravado somente após investigação concluída.
  if (assinaturaNaJanela(atual, agora)) {
    atual.ocorrencias += quantidade;
    atual.ultimaEm = ultimaIso;
    return { nova: false };
  }

  // Assinatura ainda pendente de investigação: acumula ocorrências e preserva exemplos sem marcar vistaEm.
  if (atual && !atual.vistaEm) {
    atual.ocorrencias += quantidade;
    atual.ultimaEm = ultimaIso;
    if (!atual.primeiraEm) atual.primeiraEm = agoraIso;
    atual.exemplos = mesclarExemplos(atual.exemplos, exemplos);
    return { nova: true };
  }

  estado.assinaturas[chave] = {
    assinatura,
    tenant: tenant ?? null,
    ocorrencias: quantidade,
    vistaEm: null,
    primeiraEm: agoraIso,
    ultimaEm: ultimaIso,
    exemplos: mesclarExemplos([], exemplos),
  };
  return { nova: true };
}

function confirmarInvestigada(estado, { assinatura, tenant, agora }) {
  validarData(agora);
  const chave = chaveAssinatura(tenant, assinatura);
  const agoraIso = agora.toISOString();
  const atual = estado.assinaturas[chave];

  if (atual) {
    atual.vistaEm = agoraIso;
    atual.ultimaEm = atual.ultimaEm || agoraIso;
    atual.exemplos = [];
    return atual;
  }

  estado.assinaturas[chave] = {
    assinatura,
    tenant: tenant ?? null,
    ocorrencias: 0,
    vistaEm: agoraIso,
    ultimaEm: agoraIso,
    exemplos: [],
  };
  return estado.assinaturas[chave];
}

// Lista assinaturas ainda não investigadas (vistaEm === null) em ordem FIFO.
function listarAssinaturasPendentes(estado) {
  if (!estado || !ehObjetoPlano(estado.assinaturas)) return [];
  const pendentes = [];
  for (const registro of Object.values(estado.assinaturas)) {
    if (!registro || registro.vistaEm !== null || typeof registro.assinatura !== 'string') continue;
    pendentes.push({
      assinatura: registro.assinatura,
      tenant: registro.tenant ?? null,
      ocorrencias: Number.isFinite(registro.ocorrencias) ? registro.ocorrencias : 0,
      vistaEm: null,
      primeiraEm: registro.primeiraEm || registro.ultimaEm || null,
      ultimaEm: registro.ultimaEm || null,
      exemplos: Array.isArray(registro.exemplos)
        ? registro.exemplos.map(clonarExemploSeguro)
        : [],
    });
  }

  return pendentes.sort((a, b) => {
    const tempoA = a.primeiraEm ? new Date(a.primeiraEm).getTime() : 0;
    const tempoB = b.primeiraEm ? new Date(b.primeiraEm).getTime() : 0;
    if (tempoA !== tempoB) return tempoA - tempoB;
    return chaveAssinatura(a.tenant, a.assinatura).localeCompare(
      chaveAssinatura(b.tenant, b.assinatura),
    );
  });
}

function criarCorrecao(
  estado,
  { assinatura, tenant, branch, base, commit, workflows, agora, gerarCodigo: gerar = gerarCodigo },
) {
  validarData(agora);
  // A correção publica exatamente o commit relatado, nunca a ponta do branch.
  if (typeof commit !== 'string' || !REGEX_SHA.test(commit)) {
    throw new Error('commit da correção deve ser um SHA de 40 caracteres');
  }
  const existentes = new Set(estado.correcoes.map((c) => String(c.codigo).toUpperCase()));
  const codigo = String(gerar(existentes)).trim().toUpperCase();

  const correcao = {
    codigo,
    assinatura,
    tenant,
    branch,
    base,
    commit,
    workflows: Array.isArray(workflows) ? [...workflows] : [],
    criadaEm: agora.toISOString(),
    status: 'pendente',
  };
  estado.correcoes.push(correcao);
  return correcao;
}

function decidirCorrecao(estado, { codigo, acao, agora }) {
  validarData(agora);
  if (acao !== 'publicar' && acao !== 'recusar') {
    throw new Error('Ação de correção inválida: use publicar ou recusar');
  }

  const codigoNormalizado = normalizarCodigo(codigo);
  const correcao = buscarCorrecaoPorCodigo(estado, codigoNormalizado);
  if (!correcao) {
    return { ok: false, motivo: 'inexistente' };
  }

  if (correcao.status === 'desatualizada' || correcao.status === 'substituida') {
    return { ok: false, motivo: 'desatualizado', correcao };
  }
  if (correcao.status === 'em_ajuste') {
    return { ok: false, motivo: 'em_ajuste', correcao };
  }
  if (STATUS_USADOS.has(correcao.status)) {
    return { ok: false, motivo: 'usado', correcao };
  }
  if (correcao.status === 'vencida') {
    return { ok: false, motivo: 'vencido', correcao };
  }

  if (estaVencida(correcao, agora)) {
    correcao.status = 'vencida';
    correcao.decididaEm = agora.toISOString();
    return { ok: false, motivo: 'vencido', correcao };
  }

  if (acao === 'publicar') {
    // Bloqueia nova aprovação enquanto houver outra publicação aprovada sem conclusão.
    if (estado.correcoes.some((c) => c.status === 'aprovada')) {
      return { ok: false, motivo: 'fora_de_ordem', publicando: true, correcao };
    }
    expirarPendentesVencidas(estado.correcoes, agora);
    const maisAntiga = encontrarPendenteMaisAntiga(estado.correcoes);
    if (maisAntiga !== correcao) {
      return { ok: false, motivo: 'fora_de_ordem', naFrente: maisAntiga?.codigo ?? null, correcao };
    }
    // Aprovada não é publicada: o publicador confirma o resultado com concluirPublicacao.
    correcao.status = 'aprovada';
    correcao.decididaEm = agora.toISOString();
    return { ok: true, correcao };
  }

  correcao.status = 'recusada';
  correcao.decididaEm = agora.toISOString();
  return { ok: true, correcao };
}

// Registra o resultado da publicação de uma correção aprovada: 'publicada' ou 'falhou' (com a etapa).
function concluirPublicacao(estado, { codigo, ok, etapa = null, agora }) {
  validarData(agora);
  const codigoNormalizado = normalizarCodigo(codigo);
  const correcao = buscarCorrecaoPorCodigo(estado, codigoNormalizado);
  if (!correcao || correcao.status !== 'aprovada') {
    throw new Error(`Correção ${codigoNormalizado} não está aprovada`);
  }
  correcao.status = ok ? 'publicada' : 'falhou';
  correcao.concluidaEm = agora.toISOString();
  if (!ok) correcao.etapaFalha = etapa;
  return correcao;
}

function marcarDesatualizadas(estado, workflowsPublicados) {
  if (!Array.isArray(workflowsPublicados) || workflowsPublicados.length === 0) {
    return [];
  }
  const publicados = new Set(workflowsPublicados);
  const afetadas = [];

  for (const correcao of estado.correcoes) {
    if (!Array.isArray(correcao.workflows)) continue;
    if (correcao.status !== 'pendente' && correcao.status !== 'em_ajuste') continue;
    if (correcao.workflows.some((wf) => publicados.has(wf))) {
      // Em ajuste o status fica até o fim do ajuste, que então a desatualiza.
      if (correcao.status === 'em_ajuste') correcao.desatualizarAoFim = true;
      else correcao.status = 'desatualizada';
      afetadas.push(correcao);
    }
  }
  // A conversa de um caso desatualizado se encerra: o caso volta reinvestigado.
  const codigos = new Set(afetadas.map((c) => normalizarCodigo(c.codigo)));
  for (const conversa of Object.values(estado.conversas || {})) {
    if (conversa && conversa.codigo && codigos.has(normalizarCodigo(conversa.codigo))) {
      conversa.encerrada = 'desatualizada';
    }
  }
  return afetadas;
}

// Ajuste pedido na conversa: a correção fica bloqueada enquanto a IA refaz.
function iniciarAjuste(estado, { codigo, agora }) {
  validarData(agora);
  const correcao = buscarCorrecaoPorCodigo(estado, normalizarCodigo(codigo));
  if (!correcao) return { ok: false, motivo: 'inexistente' };
  if (correcao.status !== 'pendente') return { ok: false, motivo: 'status' };
  correcao.status = 'em_ajuste';
  correcao.ajusteEm = agora.toISOString();
  return { ok: true };
}

// Fim do ajuste: com código novo a antiga é substituída; sem, volta a valer como estava.
function encerrarAjuste(estado, { codigo, codigoNovo = null }) {
  const antigo = normalizarCodigo(codigo);
  const correcao = buscarCorrecaoPorCodigo(estado, antigo);
  if (!correcao || correcao.status !== 'em_ajuste') {
    throw new Error(`Correção ${antigo} não está em ajuste`);
  }
  delete correcao.ajusteEm;
  // Outra correção do mesmo workflow foi publicada durante o ajuste: o caso volta reinvestigado.
  if (correcao.desatualizarAoFim) {
    delete correcao.desatualizarAoFim;
    if (codigoNovo !== null && codigoNovo !== undefined) {
      throw new Error(`Correção ${antigo} ficou desatualizada durante o ajuste`);
    }
    correcao.status = 'desatualizada';
    return correcao;
  }
  if (codigoNovo === null || codigoNovo === undefined) {
    correcao.status = 'pendente';
    return correcao;
  }
  correcao.status = 'substituida';
  correcao.substituidaPor = normalizarCodigo(codigoNovo);
  return correcao;
}

// Na subida do serviço: ajustes que o processo não terminou voltam a pendente.
function liberarAjustesInterrompidos(estado) {
  const liberadas = [];
  for (const correcao of estado.correcoes) {
    if (correcao.status === 'em_ajuste') {
      correcao.status = correcao.desatualizarAoFim ? 'desatualizada' : 'pendente';
      delete correcao.desatualizarAoFim;
      delete correcao.ajusteEm;
      liberadas.push(correcao.codigo);
    }
  }
  return liberadas;
}

function exigirConversa(estado, id) {
  completarEstado(estado);
  const conversa = estado.conversas[id];
  if (!conversa) throw new Error(`conversa ${id} não registrada`);
  return conversa;
}

function registrarConversa(estado, { id, tipo, codigo = null, sessionId = null, worktree, branch = null, base = null, tenant = null, assinatura = null, relatorio = null, agora }) {
  validarData(agora);
  completarEstado(estado);
  if (typeof id !== 'string' || !id) throw new Error('id da conversa obrigatório');
  if (tipo !== 'caso' && tipo !== 'geral') throw new Error('tipo da conversa inválido');
  const conversa = {
    id,
    tipo,
    codigo: codigo ? normalizarCodigo(codigo) : null,
    sessionId,
    worktree,
    branch,
    base,
    tenant,
    // A correção criada por um ajuste herda a assinatura do caso.
    assinatura,
    // Se a sessão do Claude se perder (novo deploy), a conversa recomeça a partir do relatório.
    ...(relatorio ? { relatorio } : {}),
    criadaEm: agora.toISOString(),
    ultimaEm: agora.toISOString(),
    encerrada: null,
    resumosParalelos: [],
  };
  estado.conversas[id] = conversa;
  return conversa;
}

function descartarMensagensAntigas(estado, agora) {
  const limite = agora.getTime() - RETENCAO_MENSAGENS_MS;
  for (const [id, registro] of Object.entries(estado.mensagensRobo)) {
    if (!registro || new Date(registro.em).getTime() < limite) delete estado.mensagensRobo[id];
  }
}

function vincularMensagemRobo(estado, { msgId, conversaId, agora }) {
  validarData(agora);
  exigirConversa(estado, conversaId);
  descartarMensagensAntigas(estado, agora);
  estado.mensagensRobo[msgId] = { conversaId, em: agora.toISOString() };
}

// Todo envio do robô passa por aqui; relatórios e respostas ganham a conversa depois, em vincularMensagemRobo.
function registrarMensagemRobo(estado, { msgId, texto = '', agora }) {
  validarData(agora);
  completarEstado(estado);
  if (Object.hasOwn(estado.mensagensRobo, msgId)) return;
  descartarMensagensAntigas(estado, agora);
  estado.mensagensRobo[msgId] = {
    conversaId: null, texto: String(texto).slice(0, MAX_TEXTO_AVISO), em: agora.toISOString(),
  };
}

function ehMensagemDoRobo(estado, msgId) {
  completarEstado(estado);
  return Object.hasOwn(estado.mensagensRobo, msgId);
}

// Últimos avisos sem conversa própria, do mais antigo ao mais novo: contexto para quem fala com o robô sem citar.
function listarAvisosRecentes(estado, agora) {
  validarData(agora);
  completarEstado(estado);
  const limite = agora.getTime() - JANELA_AVISOS_MS;
  return Object.values(estado.mensagensRobo)
    .filter((registro) => registro && !registro.conversaId && registro.texto && new Date(registro.em).getTime() >= limite)
    .sort((a, b) => a.em.localeCompare(b.em))
    .slice(-MAX_AVISOS_RECENTES)
    .map(({ em, texto }) => ({ em, texto }));
}

function buscarConversaPorMensagem(estado, msgId) {
  completarEstado(estado);
  const registro = estado.mensagensRobo[msgId];
  if (!registro) return null;
  return estado.conversas[registro.conversaId] || null;
}

function tocarConversa(estado, { id, agora, sessionId }) {
  validarData(agora);
  const conversa = exigirConversa(estado, id);
  conversa.ultimaEm = agora.toISOString();
  if (typeof sessionId === 'string' && sessionId) conversa.sessionId = sessionId;
  return conversa;
}

// Depois de um ajuste a conversa passa a acompanhar a correção nova (a antiga ficou substituída).
function trocarCodigoConversa(estado, { id, codigo }) {
  const conversa = exigirConversa(estado, id);
  conversa.codigo = normalizarCodigo(codigo);
  return conversa;
}

function encerrarConversa(estado, { id, motivo }) {
  const conversa = exigirConversa(estado, id);
  conversa.encerrada = motivo;
  return conversa;
}

// Conversas abertas que já não valem: 24 h sem mensagem ou correção concluída.
function listarConversasParaLimpar(estado, agora) {
  validarData(agora);
  completarEstado(estado);
  const resultado = [];
  for (const conversa of Object.values(estado.conversas)) {
    if (!conversa || conversa.encerrada) continue;
    const ociosa = agora.getTime() - new Date(conversa.ultimaEm).getTime() >= JANELA_24H_MS;
    const correcao = conversa.codigo ? buscarCorrecaoPorCodigo(estado, conversa.codigo) : null;
    if (ociosa || (correcao && STATUS_FIM_CONVERSA.has(correcao.status))) resultado.push(conversa);
  }
  return resultado;
}

function adicionarResumoParalelo(estado, { id, autor, pergunta, resposta }) {
  const conversa = exigirConversa(estado, id);
  if (!Array.isArray(conversa.resumosParalelos)) conversa.resumosParalelos = [];
  conversa.resumosParalelos.push({ autor, pergunta, resposta });
}

function consumirResumosParalelos(estado, id) {
  const conversa = exigirConversa(estado, id);
  const resumos = Array.isArray(conversa.resumosParalelos) ? conversa.resumosParalelos : [];
  conversa.resumosParalelos = [];
  return resumos;
}

// Marca uma correção desatualizada como substituída (com novo código ou null se sem substituto).
function substituirDesatualizada(estado, { codigoAntigo, codigoNovo = null }) {
  const antigo = normalizarCodigo(codigoAntigo);
  const temSubstituto = codigoNovo !== null && codigoNovo !== undefined;
  const novo = temSubstituto ? normalizarCodigo(codigoNovo) : null;
  if (temSubstituto && !novo) {
    throw new Error('Código da nova correção é inválido');
  }
  if (novo && antigo === novo) {
    throw new Error('Código substituto deve ser diferente do código antigo');
  }
  const correcao = buscarCorrecaoPorCodigo(estado, antigo);
  if (!correcao || correcao.status !== 'desatualizada') {
    throw new Error(`Correção ${antigo} não está desatualizada`);
  }
  correcao.status = 'substituida';
  correcao.substituidaPor = novo;
  return correcao;
}

function registrarCusto(estado, { usd, agora }) {
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) {
    throw new TypeError('usd deve ser um número finito não negativo');
  }
  const dia = chaveDiaUtc(agora);
  if (!ehObjetoPlano(estado.custosPorDia)) {
    estado.custosPorDia = {};
  }
  const anterior = typeof estado.custosPorDia[dia] === 'number' && Number.isFinite(estado.custosPorDia[dia])
    ? estado.custosPorDia[dia]
    : 0;
  // Arredonda para 6 casas decimais para evitar ruído binário de ponto flutuante.
  const total = Math.round((anterior + usd) * 1e6) / 1e6;
  estado.custosPorDia[dia] = total;
  return total;
}

function custoDoDia(estado, agora) {
  const dia = chaveDiaUtc(agora);
  if (!ehObjetoPlano(estado.custosPorDia)) {
    return 0;
  }
  const valor = estado.custosPorDia[dia];
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : 0;
}

module.exports = {
  carregarEstado,
  salvarEstado,
  atualizarEstado,
  avaliarAssinatura,
  confirmarInvestigada,
  listarAssinaturasPendentes,
  criarCorrecao,
  decidirCorrecao,
  concluirPublicacao,
  marcarDesatualizadas,
  substituirDesatualizada,
  registrarCusto,
  custoDoDia,
  gerarCodigo,
  iniciarAjuste,
  encerrarAjuste,
  liberarAjustesInterrompidos,
  registrarConversa,
  vincularMensagemRobo,
  registrarMensagemRobo,
  ehMensagemDoRobo,
  listarAvisosRecentes,
  buscarConversaPorMensagem,
  tocarConversa,
  trocarCodigoConversa,
  encerrarConversa,
  listarConversasParaLimpar,
  adicionarResumoParalelo,
  consumirResumosParalelos,
};
