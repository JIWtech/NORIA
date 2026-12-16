'use strict';
// Mensagens da equipe que ainda esperam resposta. Se o serviço cair no meio, na subida ele pede para
// mandarem de novo. Funções puras sobre o estado: quem chama grava com atualizarEstado.

const VALIDADE_MS = 24 * 60 * 60 * 1000;
const MAX_TEXTO = 300;

function abrirMensagem(est, { msgId, texto, agora }) {
  if (!msgId) return;
  (est.mensagensEmAberto ||= {})[msgId] = { texto: String(texto || '').slice(0, MAX_TEXTO), em: agora.toISOString() };
}

function fecharMensagens(est, msgIds) {
  for (const msgId of msgIds) {
    if (est.mensagensEmAberto) delete est.mensagensEmAberto[msgId];
  }
}

// Esvazia a lista e devolve, da mais antiga para a mais nova, as que ainda vale a pena mencionar.
function recolherMensagens(est, agora) {
  const abertas = Object.entries(est.mensagensEmAberto || {})
    .map(([msgId, { texto, em }]) => ({ msgId, texto, em }))
    .filter(({ em }) => agora.getTime() - Date.parse(em) < VALIDADE_MS)
    .sort((a, b) => Date.parse(a.em) - Date.parse(b.em));
  est.mensagensEmAberto = {};
  return abertas;
}

module.exports = { abrirMensagem, fecharMensagens, recolherMensagens };
