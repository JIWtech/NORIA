'use strict';

// Comandos aceitos no grupo: publicar/recusar + codigo de 4 caracteres [A-Z2-9].
const REGEX_COMANDO = /^(publicar|recusar)\s+([A-Z2-9]{4})$/i;

// Normaliza telefone, JID ou LID para apenas digitos antes do sufixo @/:.
function normalizarDigitos(valor) {
  if (typeof valor !== 'string') return '';
  const semDominio = valor.trim().split('@')[0].split(':')[0];
  return semDominio.replace(/\D/g, '');
}

function extrairTextoMensagem(message) {
  if (!message || typeof message !== 'object') return '';
  if (typeof message.conversation === 'string') return message.conversation;
  if (typeof message.extendedTextMessage?.text === 'string') {
    return message.extendedTextMessage.text;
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

function sanitizarMensagemErro(mensagem, segredo) {
  if (typeof mensagem !== 'string' || !mensagem) return 'erro desconhecido';
  if (typeof segredo !== 'string' || !segredo) return mensagem;
  return mensagem.split(segredo).join('[OCULTO]');
}

function lerComando(payload, { grupoJid, autorizados } = {}) {
  if (!payload || typeof payload !== 'object') return null;
  if (payload.event !== 'messages.upsert') return null;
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

  const baseLimpa = baseUrl.trim().replace(/\/+$/, '');
  const urlEnvio = `${baseLimpa}/message/sendText/${encodeURIComponent(instancia.trim())}`;

  async function enviarTexto(grupoJid, texto) {
    if (typeof grupoJid !== 'string' || !grupoJid.trim()) {
      throw new Error('grupoJid obrigatorio para enviar mensagem');
    }
    if (typeof texto !== 'string' || !texto.trim()) {
      throw new Error('texto obrigatorio para enviar mensagem');
    }

    let resposta;
    try {
      resposta = await fetchImpl(urlEnvio, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: chave,
        },
        body: JSON.stringify({
          number: grupoJid,
          text: texto,
        }),
      });
    } catch (erro) {
      throw new Error(
        `Falha ao conectar na Evolution API: ${sanitizarMensagemErro(erro?.message, chave)}`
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
