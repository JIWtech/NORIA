'use strict';
// Memória dos problemas em andamento, para cada um gerar um aviso só. Funções puras sobre o estado:
// quem chama grava com atualizarEstado.

const { MOTIVOS_GERAIS } = require('./falhas_claude.cjs');

const UM_DIA_MS = 24 * 60 * 60 * 1000;
const VALIDADE_FALHAS_MS = 7 * UM_DIA_MS;
const MAX_TENTATIVAS_CASO = 3;
const RODADAS_INSTAVEL_PARA_AVISAR = 3;

function chaveCaso({ tenant, assinatura }) {
  return `${tenant ?? ''}::${assinatura}`;
}

// No máximo um aviso por chave a cada 24 h.
function podeAvisar(est, chave, agora) {
  const avisos = (est.avisosDiarios ||= {});
  for (const [nome, em] of Object.entries(avisos)) {
    if (agora.getTime() - Date.parse(em) >= UM_DIA_MS) delete avisos[nome];
  }
  if (avisos[chave]) return false;
  avisos[chave] = agora.toISOString();
  return true;
}

// Pausa do Claude por limite do plano: dura até `ate` (ou até um sucesso, se a hora não veio).
function emPausa(est, agora) {
  const ate = est.pausaClaude?.ate;
  return Boolean(ate) && agora.getTime() < Date.parse(ate);
}

// Devolve true se este limite ainda não foi avisado. Um limite novo só existe depois que o anterior liberou.
function registrarPausa(est, { ate = null, agora }) {
  const anterior = est.pausaClaude;
  const mesmoLimite = Boolean(anterior) && (!anterior.ate || !ate || emPausa(est, agora));
  est.pausaClaude = { ate: ate || null, desde: mesmoLimite ? anterior.desde : agora.toISOString() };
  return !mesmoLimite;
}

// O Claude respondeu: limite, acesso e instabilidade ficaram para trás, e voltam a avisar se reaparecerem.
function registrarClaudeOk(est) {
  delete est.pausaClaude;
  delete est.rodadasInstavel;
  for (const motivo of MOTIVOS_GERAIS) {
    if (est.avisosDiarios) delete est.avisosDiarios[motivo];
  }
}

// Falha geral do Claude: diz se o grupo precisa saber agora.
function registrarFalhaGeral(est, { motivo, voltaEm = null, agora }) {
  if (motivo === 'limite_plano') return registrarPausa(est, { ate: voltaEm, agora });
  if (motivo === 'instavel') {
    est.rodadasInstavel = (est.rodadasInstavel || 0) + 1;
    if (est.rodadasInstavel < RODADAS_INSTAVEL_PARA_AVISAR) return false;
  }
  return podeAvisar(est, motivo, agora);
}

// Conta as falhas de um caso; `desistiu` quando ele esgotou as tentativas.
function registrarFalhaDoCaso(est, { tenant, assinatura, agora }) {
  const falhas = (est.falhasPorCaso ||= {});
  for (const [nome, registro] of Object.entries(falhas)) {
    if (agora.getTime() - Date.parse(registro.em) >= VALIDADE_FALHAS_MS) delete falhas[nome];
  }
  const chave = chaveCaso({ tenant, assinatura });
  const tentativas = (falhas[chave]?.tentativas || 0) + 1;
  const desistiu = tentativas >= MAX_TENTATIVAS_CASO;
  if (desistiu) delete falhas[chave];
  else falhas[chave] = { tentativas, em: agora.toISOString() };
  return { tentativas, desistiu };
}

function esquecerFalhasDoCaso(est, caso) {
  if (est.falhasPorCaso) delete est.falhasPorCaso[chaveCaso(caso)];
}

// O teto de gasto vira junto com o dia UTC.
function proximaViradaDoTeto(agora) {
  return new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate() + 1));
}

module.exports = {
  podeAvisar,
  emPausa,
  registrarPausa,
  registrarClaudeOk,
  registrarFalhaGeral,
  registrarFalhaDoCaso,
  esquecerFalhasDoCaso,
  proximaViradaDoTeto,
};
