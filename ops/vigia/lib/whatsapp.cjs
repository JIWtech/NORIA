'use strict';

const { ocultarSegredos, coletarSegredos } = require('./sanitizar.cjs');

// Comandos aceitos no grupo: publicar/recusar + codigo de 4 caracteres [A-Z2-9].
const REGEX_COMANDO = /^(publicar|recusar)\s+([A-Z2-9]{4})$/i;
const EVENTOS_UPSERT = new Set(['messages.upsert', 'messages_upsert']);
const TIMEOUT_PADRAO_MS = 30000;
const MAX_PROFUNDIDADE_EPHEMERAL = 5;

// Normaliza telefone, JID ou LID para apenas digitos antes do sufixo @/:.
function normalizarDigitos(valor) {
  if (typeof valor !== 'string') return '';
  const semDominio = valor.trim().split('@')[0].split(':')[0];
  return semDominio.replace(/\D/g, '');
}

function ehEventoUpsert(evento) {
  if (typeof evento !== 'string') return false;
  return EVENTOS_UPSERT.has(evento.trim().toLowerCase());
}

// Desembrulha mensagens temporarias (ephemeralMessage.message) com limite de profundidade.
function desembrulharMensagem(message) {
  let atual = message;
  let profundidade = 0;
  while (
    atual &&
    typeof atual === 'object' &&
    atual.ephemeralMessage &&
    typeof atual.ephemeralMessage === 'object' &&
    atual.ephemeralMessage.message &&
    typeof atual.ephemeralMessage.message === 'object' &&
    profundidade < MAX_PROFUNDIDADE_EPHEMERAL
  ) {
    atual = atual.ephemeralMessage.message;
    profundidade += 1;
  }
  return atual;
}

function extrairTextoMensagem(message) {
  const interna = desembrulharMensagem(message);
  if (!interna || typeof interna !== 'object') return '';
  if (typeof interna.conversation === 'string') return interna.conversation;
  if (typeof interna.extendedTextMessage?.text === 'string') {
    return interna.extendedTextMessage.text;
  }
  return '';
}

function interpretarComando(texto) {
  if (typeof texto !== 'string') return null;
  const correspondencia = REGEX_COMANDO.exec(texto.trim());
  if (!correspondencia) return null;
  return {
    acao: correspondencia[1].toLowerCase(),
    codigo: correspondencia[2].toUpperCase(),
  };
}

function listarCandidatosAutor(key) {
  const participante = typeof key.participant === 'string' ? key.participant : '';
  const ehLid = participante.trim().toLowerCase().endsWith('@lid');
  // Quando vem LID, prioriza o numero alternativo para identificar o aprovador.
  const brutos = ehLid
    ? [key.participantAlt, key.participantPn, participante]
    : [participante, key.participantAlt, key.participantPn];

  const candidatos = [];
  for (const item of brutos) {
    const digitos = normalizarDigitos(item);
    if (digitos) candidatos.push(digitos);
  }
  return candidatos;
}

// Sem nome cadastrado, o número aparece mascarado na conversa.
function nomePadrao(numero) {
  return `***${numero.slice(-4)}`;
}

// NORIA_VIGIA_AUTORIZADOS: "Nome:número" ou só o número, separados por vírgula.
function lerAutorizados(bruto) {
  if (typeof bruto !== 'string') return [];
  const lista = [];
  for (const parte of bruto.split(',')) {
    const item = parte.trim();
    if (!item) continue;
    const separador = item.lastIndexOf(':');
    const nome = separador >= 0 ? item.slice(0, separador).trim() : '';
    const numero = normalizarDigitos(separador >= 0 ? item.slice(separador + 1) : item);
    if (!numero) continue;
    lista.push({ nome: nome || nomePadrao(numero), numero });
  }
  return lista;
}

// Aceita a lista antiga (strings) e a nova ({nome, numero}).
function normalizarAutorizados(autorizados) {
  if (!Array.isArray(autorizados)) return [];
  const lista = [];
  for (const item of autorizados) {
    const numero = normalizarDigitos(typeof item === 'string' ? item : item?.numero);
    if (!numero) continue;
    const nome = typeof item === 'object' && typeof item.nome === 'string' && item.nome.trim()
      ? item.nome.trim()
      : nomePadrao(numero);
    lista.push({ nome, numero });
  }
  return lista;
}

function resolverAutorAutorizado(key, autorizados) {
  const lista = normalizarAutorizados(autorizados);
  if (lista.length === 0) return null;
  const porNumero = new Map(lista.map((item) => [item.numero, item]));
  for (const candidato of listarCandidatosAutor(key)) {
    if (porNumero.has(candidato)) return porNumero.get(candidato);
  }
  return null;
}

// contextInfo pode vir no data (Evolution v2) ou dentro da mensagem estendida.
function lerContextInfo(data) {
  const interna = desembrulharMensagem(data?.message);
  const candidatos = [data?.contextInfo, interna?.extendedTextMessage?.contextInfo];
  const info = { stanzaId: null, mencionados: [] };
  for (const ctx of candidatos) {
    if (!ctx || typeof ctx !== 'object') continue;
    if (!info.stanzaId && typeof ctx.stanzaId === 'string' && ctx.stanzaId) info.stanzaId = ctx.stanzaId;
    if (Array.isArray(ctx.mentionedJid)) {
      for (const jid of ctx.mentionedJid) if (typeof jid === 'string') info.mencionados.push(jid);
    }
  }
  return info;
}

function removerMencoes(texto, digitosRobo) {
  let limpo = texto;
  for (const digitos of digitosRobo) {
    limpo = limpo.split(`@${digitos}`).join(' ');
  }
  return limpo.replace(/\s+/g, ' ').trim();
}

// Lê uma mensagem do grupo: comando (publicar/recusar) ou conversa com o robô (citação ou menção).
function lerMensagem(payload, { grupoJid, autorizados, roboIds = [] } = {}) {
  if (!payload || typeof payload !== 'object') return null;
  if (!ehEventoUpsert(payload.event)) return null;
  if (typeof grupoJid !== 'string' || !grupoJid.trim()) return null;

  const data = payload.data;
  const key = data?.key;
  if (!key || typeof key !== 'object') return null;
  if (key.remoteJid !== grupoJid) return null;
  if (key.fromMe === true) return null;

  const autor = resolverAutorAutorizado(key, autorizados);
  if (!autor) return null;

  const textoBruto = extrairTextoMensagem(data.message);
  const comando = interpretarComando(textoBruto);
  if (comando) {
    return { tipo: 'comando', acao: comando.acao, codigo: comando.codigo, autor: autor.numero, autorNome: autor.nome };
  }

  const digitosRobo = new Set((Array.isArray(roboIds) ? roboIds : []).map(normalizarDigitos).filter(Boolean));
  const { stanzaId, mencionados } = lerContextInfo(data);
  const mencionaRobo = mencionados.some((jid) => digitosRobo.has(normalizarDigitos(jid)));
  if (!stanzaId && !mencionaRobo) return null;

  const texto = removerMencoes(textoBruto, digitosRobo);
  if (!texto) return null;

  return {
    tipo: 'conversa',
    autor: { nome: autor.nome, numero: autor.numero },
    texto,
    msgId: typeof key.id === 'string' ? key.id : null,
    citadaId: stanzaId,
    mencionaRobo,
  };
}

function sanitizarErro(erro, segredosBase) {
  const mensagem = typeof erro?.message === 'string' && erro.message.trim()
    ? erro.message
    : 'erro desconhecido';
  const segredos = new Set(segredosBase);
  for (const item of coletarSegredos(erro)) {
    segredos.add(item);
  }
  return ocultarSegredos(mensagem, segredos);
}

function validarTimeoutMs(valor) {
  if (typeof valor !== 'number' || !Number.isFinite(valor) || valor <= 0) {
    throw new Error('timeoutMs invalido para o cliente Evolution');
  }
  return valor;
}

async function fetchComTimeout(
  fetchImpl,
  url,
  init,
  { timeoutMs, setTimeoutImpl, clearTimeoutImpl }
) {
  const controlador = new AbortController();
  let expirou = false;
  let temporizador;

  const erroTimeout = new Error(
    `Tempo limite (${timeoutMs}ms) excedido ao enviar mensagem na Evolution API`
  );
  erroTimeout.codigo = 'TIMEOUT';

  const promessaTimeout = new Promise((_, reject) => {
    temporizador = setTimeoutImpl(() => {
      expirou = true;
      controlador.abort();
      reject(erroTimeout);
    }, timeoutMs);
  });

  const promessaFetch = Promise.resolve().then(() =>
    fetchImpl(url, { ...init, signal: controlador.signal })
  );

  try {
    return await Promise.race([promessaFetch, promessaTimeout]);
  } catch (erro) {
    if (expirou) throw erroTimeout;
    throw erro;
  } finally {
    clearTimeoutImpl(temporizador);
  }
}

function montarCorpoEnvio(grupoJid, texto, citar) {
  const corpo = { number: grupoJid, text: texto };
  if (citar && typeof citar.id === 'string' && citar.id) {
    corpo.quoted = {
      key: { id: citar.id },
      message: { conversation: typeof citar.texto === 'string' ? citar.texto : '' },
    };
  }
  return corpo;
}

async function lerIdEnviado(resposta) {
  if (typeof resposta.json !== 'function') return null;
  try {
    const corpo = await resposta.json();
    const id = corpo?.key?.id;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}

// Compatibilidade: só os comandos publicar/recusar, com o autor como número.
function lerComando(payload, opcoes = {}) {
  const mensagem = lerMensagem(payload, opcoes);
  if (!mensagem || mensagem.tipo !== 'comando') return null;
  return { codigo: mensagem.codigo, acao: mensagem.acao, autor: mensagem.autor };
}

function criarClienteEvolution({
  baseUrl,
  chave,
  instancia,
  fetchImpl = globalThis.fetch,
  timeoutMs = TIMEOUT_PADRAO_MS,
  setTimeoutImpl = setTimeout,
  clearTimeoutImpl = clearTimeout,
} = {}) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw new Error('baseUrl da Evolution API e obrigatorio');
  }
  if (typeof chave !== 'string' || !chave.trim()) {
    throw new Error('chave da Evolution API e obrigatoria');
  }
  if (typeof instancia !== 'string' || !instancia.trim()) {
    throw new Error('instancia da Evolution API e obrigatoria');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('fetchImpl invalido para o cliente Evolution');
  }
  if (typeof setTimeoutImpl !== 'function' || typeof clearTimeoutImpl !== 'function') {
    throw new Error('temporizador invalido para o cliente Evolution');
  }

  const timeoutPadrao = validarTimeoutMs(timeoutMs);
  const segredosBase = coletarSegredos({ apiKey: chave });
  const baseLimpa = baseUrl.trim().replace(/\/+$/, '');
  const urlEnvio = `${baseLimpa}/message/sendText/${encodeURIComponent(instancia.trim())}`;

  async function enviarTexto(grupoJid, texto, { timeoutMs: timeoutEnvio = timeoutPadrao, citar } = {}) {
    if (typeof grupoJid !== 'string' || !grupoJid.trim()) {
      throw new Error('grupoJid obrigatorio para enviar mensagem');
    }
    if (typeof texto !== 'string' || !texto.trim()) {
      throw new Error('texto obrigatorio para enviar mensagem');
    }

    const limiteMs = validarTimeoutMs(timeoutEnvio);
    let resposta;
    try {
      resposta = await fetchComTimeout(
        fetchImpl,
        urlEnvio,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: chave,
          },
          body: JSON.stringify(montarCorpoEnvio(grupoJid, texto, citar)),
        },
        {
          timeoutMs: limiteMs,
          setTimeoutImpl,
          clearTimeoutImpl,
        }
      );
    } catch (erro) {
      if (erro?.codigo === 'TIMEOUT') {
        throw erro;
      }
      throw new Error(
        `Falha ao conectar na Evolution API: ${sanitizarErro(erro, segredosBase)}`
      );
    }

    if (!resposta || !resposta.ok) {
      const status = resposta?.status ?? 'desconhecido';
      throw new Error(`Falha ao enviar mensagem na Evolution API (HTTP ${status})`);
    }

    // O id da mensagem enviada liga as respostas da equipe à conversa certa.
    return { id: await lerIdEnviado(resposta) };
  }

  return { enviarTexto };
}

module.exports = {
  criarClienteEvolution,
  lerComando,
  lerMensagem,
  lerAutorizados,
};
