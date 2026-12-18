'use strict';

// Madrugada sem mensagem automática: das 23h às 7h (Brasília) as rodadas de checagem não rodam,
// então nenhum caso ou aviso sai sozinho. A conversa (alguém chamando no grupo) continua funcionando,
// porque chega pelo webhook. A rodada das 7h pega tudo o que aconteceu à noite.

const test = require('node:test');
const assert = require('node:assert/strict');

const { emSilencio, lerJanelaSilencio } = require('../lib/silencio.cjs');
const { iniciarServico } = require('../servico.cjs');

// 23h30, 6h59, 7h00 e 22h59 em Brasília (UTC-3).
const AS_23H30 = new Date('2026-12-19T02:30:00.000Z');
const AS_6H59 = new Date('2026-12-19T09:59:00.000Z');
const AS_7H00 = new Date('2026-12-19T10:00:00.000Z');
const AS_22H59 = new Date('2026-12-19T01:59:00.000Z');

test('janela padrão é das 23h às 7h de Brasília', () => {
  const janela = lerJanelaSilencio({});
  assert.equal(emSilencio(AS_23H30, janela), true);
  assert.equal(emSilencio(AS_6H59, janela), true);
  assert.equal(emSilencio(AS_7H00, janela), false);
  assert.equal(emSilencio(AS_22H59, janela), false);
});

test('NORIA_VIGIA_SILENCIO muda a janela ou desliga a trava', () => {
  const outra = lerJanelaSilencio({ NORIA_VIGIA_SILENCIO: '22-6' });
  assert.equal(emSilencio(AS_22H59, outra), true);
  assert.equal(emSilencio(AS_6H59, outra), false);
  assert.equal(emSilencio(AS_23H30, lerJanelaSilencio({ NORIA_VIGIA_SILENCIO: 'desligado' })), false);
  // Valor inválido não desliga a proteção: volta ao padrão.
  assert.equal(emSilencio(AS_23H30, lerJanelaSilencio({ NORIA_VIGIA_SILENCIO: 'xyz' })), true);
});

function criarRelogioFalso() {
  let agoraMs = 0;
  let proximoId = 1;
  const tarefas = new Map();
  return {
    setTimeoutImpl(fn, atrasoMs) {
      const id = proximoId++;
      tarefas.set(id, { id, fn, disparaEm: agoraMs + atrasoMs });
      return id;
    },
    clearTimeoutImpl(id) { tarefas.delete(id); },
    async avancar(ms) {
      agoraMs += ms;
      for (;;) {
        const prontas = [...tarefas.values()].filter((t) => t.disparaEm <= agoraMs).sort((a, b) => a.disparaEm - b.disparaEm);
        if (prontas.length === 0) break;
        tarefas.delete(prontas[0].id);
        prontas[0].fn();
        await new Promise((r) => setImmediate(r));
      }
    },
  };
}

test('de madrugada a rodada não roda e o log diz por quê; às 7h volta a rodar', async () => {
  const relogio = criarRelogioFalso();
  let agora = AS_23H30;
  let checagens = 0;
  const logs = [];
  const servico = await iniciarServico({
    env: { NORIA_VIGIA_WEBHOOK_TOKEN: 'tok-silencio' },
    porta: 0,
    host: '127.0.0.1',
    criarProcessadorImpl: () => async () => {},
    executarChecagemImpl: async () => { checagens += 1; },
    agora: () => agora,
    setTimeoutImpl: relogio.setTimeoutImpl,
    clearTimeoutImpl: relogio.clearTimeoutImpl,
    registrarSinal: () => {},
    removerSinal: () => {},
    aoLog: (m) => logs.push(m),
    aoErro: () => {},
  });
  try {
    await relogio.avancar(60 * 1000);
    assert.equal(checagens, 0);
    assert.equal(logs.filter((l) => /silêncio/.test(l)).length, 1);

    // Outras rodadas na mesma madrugada não repetem o log.
    await relogio.avancar(45 * 60 * 1000);
    assert.equal(checagens, 0);
    assert.equal(logs.filter((l) => /silêncio/.test(l)).length, 1);

    agora = AS_7H00;
    await relogio.avancar(45 * 60 * 1000);
    assert.equal(checagens, 1);
  } finally {
    await servico.desligar();
  }
});
