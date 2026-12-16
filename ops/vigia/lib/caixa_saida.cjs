'use strict';
// Envio ao grupo que não perde mensagem: se o WhatsApp falhar, ela fica no estado e sai na rodada seguinte.

const crypto = require('node:crypto');
const { comRegistroDeEnvios } = require('./whatsapp.cjs');
const { descreverMomento } = require('./linguagem.cjs');

const MAX_PENDENTES = 30;
const VALIDADE_MS = 3 * 24 * 60 * 60 * 1000;
// Abaixo disso o atraso não merece explicação.
const ATRASO_EXPLICADO_MS = 30 * 60 * 1000;

function textoAtrasado({ texto, em }, agora) {
  if (agora.getTime() - Date.parse(em) < ATRASO_EXPLICADO_MS) return texto;
  return `🕓 Era pra ter chegado ${descreverMomento(em, agora)}, mas o WhatsApp estava fora:\n\n${texto}`;
}

// `atualizar(fn)` grava o estado. Opções do envio: `citar`, `conversaId` (liga o reenvio à conversa)
// e `efemera` (recado de momento, que não faz sentido entregar depois).
function criarMensageiro({ cliente, atualizar, estadoMod, agora = () => new Date(), aoLog = () => {} }) {
  const registrado = comRegistroDeEnvios(
    cliente,
    (envio) => atualizar((e) => estadoMod.registrarMensagemRobo(e, { ...envio, agora: agora() })),
    aoLog,
  );

  function guardar(mensagem) {
    try {
      atualizar((e) => {
        e.mensagensPendentes = [...(e.mensagensPendentes || []), mensagem].slice(-MAX_PENDENTES);
      });
    } catch (erro) {
      aoLog(`[vigia] mensagem perdida, não consegui guardar para reenviar: ${erro?.message || erro}`);
    }
  }

  async function enviarTexto(grupoJid, texto, { efemera = false, conversaId = null, ...envio } = {}) {
    try {
      return await registrado.enviarTexto(grupoJid, texto, envio);
    } catch (erro) {
      aoLog(`[vigia] WhatsApp não aceitou a mensagem${efemera ? '' : '; reenvio na próxima rodada'}: ${erro?.message || erro}`);
      if (!efemera) {
        guardar({ id: crypto.randomUUID(), grupoJid, texto, conversaId, citar: envio.citar || null, em: agora().toISOString() });
      }
      return { id: null };
    }
  }

  function tirarDaFila(id, enviado, conversaId) {
    atualizar((e) => {
      e.mensagensPendentes = (e.mensagensPendentes || []).filter((m) => m.id !== id);
      if (enviado?.id && conversaId && e.conversas[conversaId]) {
        estadoMod.vincularMensagemRobo(e, { msgId: enviado.id, conversaId, agora: agora() });
      }
    });
  }

  // Em ordem, parando na primeira falha: o resto tenta de novo na próxima rodada.
  async function reenviarPendentes() {
    const pendentes = atualizar((e) => {
      e.mensagensPendentes = (e.mensagensPendentes || []).filter((m) => agora().getTime() - Date.parse(m.em) < VALIDADE_MS);
      return [...e.mensagensPendentes];
    });
    for (const mensagem of pendentes) {
      let enviado;
      try {
        enviado = await registrado.enviarTexto(
          mensagem.grupoJid, textoAtrasado(mensagem, agora()), mensagem.citar ? { citar: mensagem.citar } : {},
        );
      } catch (erro) {
        aoLog(`[vigia] WhatsApp continua fora, ${pendentes.length} mensagem(ns) esperando: ${erro?.message || erro}`);
        return;
      }
      tirarDaFila(mensagem.id, enviado, mensagem.conversaId);
    }
  }

  return { ...cliente, enviarTexto, reenviarPendentes };
}

module.exports = { criarMensageiro };
