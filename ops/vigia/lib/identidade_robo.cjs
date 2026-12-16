'use strict';
// O WhatsApp identifica o robô no grupo por um LID, diferente do número: citações e menções chegam com ele.
// Aqui o serviço descobre o ID que falta pela lista de participantes, sem ninguém precisar cadastrar.

const { normalizarDigitos } = require('./whatsapp.cjs');

// IDs do participante que é o robô e ainda não estão em roboIds; null se o robô não está na lista.
function idsQueFaltam(roboIds, participantes) {
  const conhecidos = new Set(roboIds.map(normalizarDigitos).filter(Boolean));
  for (const participante of participantes) {
    const ids = [participante?.id, participante?.phoneNumber].filter((id) => normalizarDigitos(id));
    if (ids.some((id) => conhecidos.has(normalizarDigitos(id)))) {
      return ids.filter((id) => !conhecidos.has(normalizarDigitos(id)));
    }
  }
  return null;
}

// Completa `roboIds` no próprio array, que o leitor de mensagens já usa. Depois de achar o robô, não consulta mais.
function criarIdentidadeRobo({ roboIds, listarParticipantes, aoLog = () => {} }) {
  let resolvida = false;

  async function completar() {
    // Sem nenhum ID cadastrado não há como saber quem é o robô (e as menções estão desligadas de propósito).
    if (resolvida || roboIds.length === 0) return;
    try {
      const faltam = idsQueFaltam(roboIds, await listarParticipantes());
      if (!faltam) {
        aoLog('[conversa] não achei o robô entre os participantes do grupo; confira NORIA_VIGIA_ROBO_IDS');
        return;
      }
      roboIds.push(...faltam);
      resolvida = true;
    } catch (erro) {
      aoLog(`[conversa] não consegui descobrir o ID do robô no grupo; tento de novo na próxima rodada: ${erro?.message || erro}`);
    }
  }

  return { completar };
}

module.exports = { criarIdentidadeRobo };
