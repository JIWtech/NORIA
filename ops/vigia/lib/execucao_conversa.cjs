'use strict';
// Uma chamada do Claude feita pela conversa: confere o saldo, garante a pasta do caso, recomeça quando a
// sessão se perdeu e grava custo e limite no estado. Quem fala com o grupo é o conversador.

const { custoAContar } = require('./falhas_claude.cjs');
const episodios = require('./episodios.cjs');

// Falhas que a rodada também avisaria: registradas aqui, o grupo não ouve a mesma coisa duas vezes.
const FALHAS_COMPARTILHADAS = new Set(['limite_plano', 'sem_acesso', 'configuracao']);

// O que sobrou do caso quando a sessão do Claude se perde (todo deploy apaga as sessões).
function montarContextoCaso(conversa) {
  if (conversa.tipo !== 'caso') return null;
  const { codigo, tenant, branch, base, relatorio = null } = conversa;
  return { codigo, tenant, branch, base, relatorio };
}

function criarExecucaoConversa({ deps, atualizar, agora, aoLog }) {
  const { estadoMod, limites } = deps;

  async function executar(conversa, params, { signal, validar }) {
    const rodar = (extras) => deps.executarClaude(deps.montarChamadaConversa({ ...params, ...extras }), { signal, validar });
    const contextoCaso = montarContextoCaso(conversa);
    if (params.sessionId) {
      const resultado = await rodar({});
      if (resultado?.motivo !== 'sessao_perdida') return resultado;
      aoLog('[conversa] sessão do Claude perdida; recomeçando a partir do relatório do caso');
    }
    return rodar({ sessionId: null, contextoCaso });
  }

  function registrarDesfecho(resultado, tetoUsd) {
    const margem = Number.isFinite(limites.margem) ? limites.margem : 1;
    atualizar((e) => {
      const instante = agora();
      const usd = custoAContar(resultado, tetoUsd * margem);
      if (usd > 0) estadoMod.registrarCusto(e, { usd, agora: instante });
      if (resultado?.ok === true) {
        episodios.registrarClaudeOk(e);
      } else if (FALHAS_COMPARTILHADAS.has(resultado?.motivo)) {
        episodios.registrarFalhaGeral(e, { motivo: resultado.motivo, voltaEm: resultado.voltaEm, agora: instante });
      }
    });
  }

  // `aoComecar` roda depois do saldo conferido e antes da espera por uma vaga (o "vendo…" do grupo).
  // Devolve o resultado do Claude, ou { ok: false, motivo: 'ocupado' | 'teto' } quando não há saldo.
  async function chamar(conversa, { prioridade, signal, validar, consumirResumos, aoComecar, ...params }) {
    const reserva = limites.reservar(params.tetoUsd);
    if (!reserva.ok) return { ok: false, motivo: reserva.temporario ? 'ocupado' : 'teto' };
    let liberarVaga = null;
    try {
      if (aoComecar) await aoComecar();
      if (typeof deps.garantirWorktree === 'function') await deps.garantirWorktree(conversa);
      liberarVaga = await limites.adquirir(prioridade);
      const resumosParalelos = consumirResumos
        ? atualizar((e) => estadoMod.consumirResumosParalelos(e, conversa.id))
        : [];
      const resultado = await executar(
        conversa, { ...params, worktree: conversa.worktree, resumosParalelos }, { signal, validar },
      );
      registrarDesfecho(resultado, params.tetoUsd);
      return resultado;
    } finally {
      if (liberarVaga) liberarVaga();
      reserva.confirmar();
    }
  }

  return { chamar };
}

module.exports = { criarExecucaoConversa };
