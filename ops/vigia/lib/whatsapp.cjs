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

function resolverAutorAutorizado(key, autorizados) {
  if (!Array.isArray(autorizados) || autorizados.length === 0) return null;

  const permitidos = new Set();
  for (const item of autorizados) {
    const digitos = normalizarDigitos(item);
    if (digitos) permitidos.add(digitos);
  }
  if (permitidos.size === 0) return null;

  for (const candidato of listarCandidatosAutor(key)) {
    if (permitidos.has(candidato)) return candidato;
  }
  return null;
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

function lerComando(payload, { grupoJid, autorizados } = {}) {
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

  const comando = interpretarComando(extrairTextoMensagem(data.message));
  if (!comando) return null;

  return {
    codigo: comando.codigo,
    acao: comando.acao,
    autor,
  };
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

  async function enviarTexto(grupoJid, texto, { timeoutMs: timeoutEnvio = timeoutPadrao } = {}) {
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
          body: JSON.stringify({
            number: grupoJid,
            text: texto,
          }),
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
  }

  return { enviarTexto };
}

module.exports = {
  criarClienteEvolution,
  lerComando,
};
