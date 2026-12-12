'use strict';

// Limites compartilhados por investigações e conversas no processo único do serviço:
// quantos `claude` rodam ao mesmo tempo e quanto do teto diário já está reservado.
// Fica em memória de propósito: checagem, publicador e conversa vivem no mesmo processo,
// e uma queda não deixa trava órfã em disco.

function arredondar(valor) {
  return Math.round(valor * 1e6) / 1e6;
}

function criarLimitesClaude({ maxProcessos = 2, tetoDiaUsd, lerCustoDoDia } = {}) {
  if (!Number.isInteger(maxProcessos) || maxProcessos < 1) {
    throw new Error('maxProcessos deve ser um inteiro positivo');
  }
  if (typeof tetoDiaUsd !== 'number' || !Number.isFinite(tetoDiaUsd) || tetoDiaUsd <= 0) {
    throw new Error('tetoDiaUsd deve ser um número positivo');
  }
  if (typeof lerCustoDoDia !== 'function') {
    throw new Error('lerCustoDoDia é obrigatório');
  }

  let emUso = 0;
  const filaAlta = [];
  const filaNormal = [];
  let somaReservas = 0;

  function entregarVaga(resolver) {
    emUso += 1;
    let liberado = false;
    resolver(() => {
      if (liberado) return;
      liberado = true;
      emUso -= 1;
      const proximo = filaAlta.shift() || filaNormal.shift();
      if (proximo) entregarVaga(proximo);
    });
  }

  // Perguntas ('alta') furam a fila das investigações e ajustes ('normal').
  function adquirir(prioridade = 'normal') {
    return new Promise((resolve) => {
      if (emUso < maxProcessos) {
        entregarVaga(resolve);
        return;
      }
      (prioridade === 'alta' ? filaAlta : filaNormal).push(resolve);
    });
  }

  // Reserva o teto da chamada antes de começar, para chamadas paralelas não estourarem o dia.
  function reservar(usd) {
    if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) {
      throw new TypeError('usd deve ser um número finito não negativo');
    }
    const total = arredondar(lerCustoDoDia() + somaReservas + usd);
    if (total > tetoDiaUsd) return { ok: false };

    somaReservas = arredondar(somaReservas + usd);
    let ativa = true;
    const soltar = () => {
      if (!ativa) return;
      ativa = false;
      somaReservas = arredondar(somaReservas - usd);
    };
    // Quem chamou grava o custo real no estado (registrarCusto); aqui só sai a reserva.
    return { ok: true, confirmar: soltar, cancelar: soltar };
  }

  return {
    adquirir,
    reservar,
    ocupados: () => emUso,
    reservado: () => somaReservas,
  };
}

module.exports = { criarLimitesClaude };
