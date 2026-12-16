'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const estadoMod = require('../lib/estado.cjs');

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const T0 = new Date('2026-12-11T12:00:00.000Z');
const horas = (h) => new Date(T0.getTime() + h * 3600 * 1000);

function vazio() {
  return { pontoControle: null, assinaturas: {}, correcoes: [] };
}

function comCorrecao(codigo = 'AB2C', extra = {}) {
  const est = vazio();
  estadoMod.criarCorrecao(est, {
    assinatura: 'sig',
    tenant: 'salon',
    branch: 'vigia/x',
    base: SHA_B,
    commit: SHA_A,
    workflows: ['wf1'],
    agora: T0,
    gerarCodigo: () => codigo,
    ...extra,
  });
  return est;
}

test('criarCorrecao exige commit SHA e o guarda', () => {
  const est = vazio();
  assert.throws(() =>
    estadoMod.criarCorrecao(est, {
      assinatura: 's', tenant: 't', branch: 'b', base: SHA_B, workflows: [], agora: T0,
    }),
  /commit/);
  assert.throws(() =>
    estadoMod.criarCorrecao(est, {
      assinatura: 's', tenant: 't', branch: 'b', base: SHA_B, commit: 'main', workflows: [], agora: T0,
    }),
  /commit/);
  const ok = comCorrecao();
  assert.equal(ok.correcoes[0].commit, SHA_A);
});

test('decidirCorrecao recusa publicar correção em_ajuste', () => {
  const est = comCorrecao();
  assert.equal(estadoMod.iniciarAjuste(est, { codigo: 'AB2C', agora: T0 }).ok, true);
  const r = estadoMod.decidirCorrecao(est, { codigo: 'AB2C', acao: 'publicar', agora: horas(1) });
  assert.deepEqual({ ok: r.ok, motivo: r.motivo }, { ok: false, motivo: 'em_ajuste' });
  assert.equal(est.correcoes[0].status, 'em_ajuste');
});

test('iniciarAjuste só a partir de pendente', () => {
  const est = comCorrecao();
  estadoMod.decidirCorrecao(est, { codigo: 'AB2C', acao: 'publicar', agora: horas(1) });
  const r = estadoMod.iniciarAjuste(est, { codigo: 'AB2C', agora: horas(1) });
  assert.deepEqual(r, { ok: false, motivo: 'status' });
  assert.equal(est.correcoes[0].status, 'aprovada');
  assert.deepEqual(estadoMod.iniciarAjuste(est, { codigo: 'ZZZZ', agora: T0 }), { ok: false, motivo: 'inexistente' });
});

test('encerrarAjuste sem código novo volta a pendente com o mesmo commit', () => {
  const est = comCorrecao();
  estadoMod.iniciarAjuste(est, { codigo: 'AB2C', agora: T0 });
  const c = estadoMod.encerrarAjuste(est, { codigo: 'AB2C', codigoNovo: null });
  assert.equal(c.status, 'pendente');
  assert.equal(c.commit, SHA_A);
  assert.equal(estadoMod.decidirCorrecao(est, { codigo: 'AB2C', acao: 'publicar', agora: horas(1) }).ok, true);
});

test('encerrarAjuste com código novo marca substituida', () => {
  const est = comCorrecao();
  estadoMod.iniciarAjuste(est, { codigo: 'AB2C', agora: T0 });
  const c = estadoMod.encerrarAjuste(est, { codigo: 'AB2C', codigoNovo: 'XY3Z' });
  assert.equal(c.status, 'substituida');
  assert.equal(c.substituidaPor, 'XY3Z');
  assert.throws(() => estadoMod.encerrarAjuste(est, { codigo: 'AB2C', codigoNovo: null }), /ajuste/);
});

test('correção em_ajuste segura a ordem de publicação', () => {
  const est = comCorrecao('AB2C');
  estadoMod.criarCorrecao(est, {
    assinatura: 's2', tenant: 'nubia', branch: 'vigia/y', base: SHA_B, commit: SHA_B,
    workflows: ['wf2'], agora: horas(1), gerarCodigo: () => 'CD3E',
  });
  estadoMod.iniciarAjuste(est, { codigo: 'AB2C', agora: horas(1) });
  const r = estadoMod.decidirCorrecao(est, { codigo: 'CD3E', acao: 'publicar', agora: horas(2) });
  assert.equal(r.motivo, 'fora_de_ordem');
});

test('liberarAjustesInterrompidos devolve em_ajuste a pendente', () => {
  const est = comCorrecao();
  estadoMod.iniciarAjuste(est, { codigo: 'AB2C', agora: T0 });
  assert.deepEqual(estadoMod.liberarAjustesInterrompidos(est), ['AB2C']);
  assert.equal(est.correcoes[0].status, 'pendente');
  assert.deepEqual(estadoMod.liberarAjustesInterrompidos(est), []);
});

function comConversa(est = comCorrecao()) {
  estadoMod.registrarConversa(est, {
    id: 'AB2C', tipo: 'caso', codigo: 'AB2C', sessionId: 'sess-1',
    worktree: '/w/x', branch: 'vigia/x', base: SHA_B, tenant: 'salon', agora: T0,
  });
  return est;
}

test('mensagem do robô leva à conversa; desconhecida dá null', () => {
  const est = comConversa();
  estadoMod.vincularMensagemRobo(est, { msgId: 'MSG1', conversaId: 'AB2C', agora: T0 });
  assert.equal(estadoMod.buscarConversaPorMensagem(est, 'MSG1').id, 'AB2C');
  assert.equal(estadoMod.buscarConversaPorMensagem(est, 'OUTRA'), null);
  assert.throws(() => estadoMod.vincularMensagemRobo(est, { msgId: 'M2', conversaId: 'NAO', agora: T0 }), /conversa/);
});

test('mapa de mensagens poda registros com mais de 7 dias', () => {
  const est = comConversa();
  estadoMod.vincularMensagemRobo(est, { msgId: 'VELHA', conversaId: 'AB2C', agora: T0 });
  estadoMod.vincularMensagemRobo(est, { msgId: 'NOVA', conversaId: 'AB2C', agora: horas(24 * 8) });
  assert.equal(estadoMod.buscarConversaPorMensagem(est, 'VELHA'), null);
  assert.equal(estadoMod.buscarConversaPorMensagem(est, 'NOVA').id, 'AB2C');
});

test('conversa guarda a assinatura do caso e troca de código após ajuste', () => {
  const est = comCorrecao();
  estadoMod.registrarConversa(est, {
    id: 'AB2C', tipo: 'caso', codigo: 'AB2C', sessionId: 'sess-1', assinatura: 'salon:timeout',
    worktree: '/w/x', branch: 'vigia/x', base: SHA_B, tenant: 'salon', agora: T0,
  });
  assert.equal(est.conversas.AB2C.assinatura, 'salon:timeout');
  estadoMod.trocarCodigoConversa(est, { id: 'AB2C', codigo: 'cd3e' });
  assert.equal(est.conversas.AB2C.codigo, 'CD3E');
  assert.throws(() => estadoMod.trocarCodigoConversa(est, { id: 'NAO', codigo: 'X' }), /conversa/);
});

test('correção em ajuste atingida por publicação fica desatualizada ao fim do ajuste', () => {
  const est = comConversa();
  estadoMod.iniciarAjuste(est, { codigo: 'AB2C', agora: T0 });
  const workflows = est.correcoes[0].workflows;
  const afetadas = estadoMod.marcarDesatualizadas(est, workflows);
  assert.deepEqual(afetadas.map((c) => c.codigo), ['AB2C']);
  assert.equal(est.correcoes[0].status, 'em_ajuste');
  assert.equal(est.correcoes[0].desatualizarAoFim, true);
  assert.equal(est.conversas.AB2C.encerrada, 'desatualizada');
  estadoMod.encerrarAjuste(est, { codigo: 'AB2C', codigoNovo: null });
  assert.equal(est.correcoes[0].status, 'desatualizada');
  assert.equal(est.correcoes[0].desatualizarAoFim, undefined);

  // Queda no meio desse ajuste: a recuperação também a deixa desatualizada.
  const est2 = comConversa();
  estadoMod.iniciarAjuste(est2, { codigo: 'AB2C', agora: T0 });
  estadoMod.marcarDesatualizadas(est2, ['wf1']);
  estadoMod.liberarAjustesInterrompidos(est2);
  assert.equal(est2.correcoes[0].status, 'desatualizada');
});

test('tocarConversa atualiza ultimaEm e sessionId', () => {
  const est = comConversa();
  estadoMod.tocarConversa(est, { id: 'AB2C', agora: horas(3), sessionId: 'sess-2' });
  assert.equal(est.conversas.AB2C.ultimaEm, horas(3).toISOString());
  assert.equal(est.conversas.AB2C.sessionId, 'sess-2');
});

test('listarConversasParaLimpar: 24h sem mensagem e correção publicada', () => {
  const est = comConversa();
  estadoMod.registrarConversa(est, {
    id: 'geral:2026-12-11', tipo: 'geral', codigo: null, sessionId: null,
    worktree: '/w/g', branch: null, base: SHA_B, tenant: null, agora: horas(20),
  });
  assert.deepEqual(estadoMod.listarConversasParaLimpar(est, horas(10)).map((c) => c.id), []);
  assert.deepEqual(estadoMod.listarConversasParaLimpar(est, horas(25)).map((c) => c.id), ['AB2C']);

  const est2 = comConversa();
  est2.correcoes[0].status = 'publicada';
  assert.deepEqual(estadoMod.listarConversasParaLimpar(est2, horas(1)).map((c) => c.id), ['AB2C']);

  estadoMod.encerrarConversa(est2, { id: 'AB2C', motivo: 'concluida' });
  assert.equal(est2.conversas.AB2C.encerrada, 'concluida');
  assert.deepEqual(estadoMod.listarConversasParaLimpar(est2, horas(1)), []);
});

test('marcarDesatualizadas encerra a conversa do caso', () => {
  const est = comConversa();
  const afetadas = estadoMod.marcarDesatualizadas(est, ['wf1']);
  assert.equal(afetadas.length, 1);
  assert.equal(est.conversas.AB2C.encerrada, 'desatualizada');
});

test('estado antigo sem conversas carrega normalmente', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-conv-'));
  const arquivo = path.join(dir, 'estado.json');
  fs.writeFileSync(arquivo, JSON.stringify(vazio()));
  const est = estadoMod.carregarEstado(arquivo);
  assert.deepEqual(est.conversas, {});
  assert.deepEqual(est.mensagensRobo, {});
  fs.rmSync(dir, { recursive: true, force: true });
});

test('registrarMensagemRobo reconhece avisos sem conversa e não desfaz o vínculo de um caso', () => {
  const est = comConversa();
  estadoMod.registrarMensagemRobo(est, { msgId: 'AVISO', texto: 'não bate com o dev', agora: T0 });
  assert.equal(estadoMod.ehMensagemDoRobo(est, 'AVISO'), true);
  assert.equal(estadoMod.ehMensagemDoRobo(est, 'OUTRA'), false);
  assert.equal(estadoMod.buscarConversaPorMensagem(est, 'AVISO'), null);

  estadoMod.vincularMensagemRobo(est, { msgId: 'REL', conversaId: 'AB2C', agora: T0 });
  estadoMod.registrarMensagemRobo(est, { msgId: 'REL', texto: 'relatório', agora: T0 });
  assert.equal(estadoMod.buscarConversaPorMensagem(est, 'REL').id, 'AB2C');
});

test('listarAvisosRecentes traz só os últimos avisos sem conversa, das últimas 24 h', () => {
  const est = comConversa();
  estadoMod.registrarMensagemRobo(est, { msgId: 'A0', texto: 'velho', agora: T0 });
  for (const n of [1, 2, 3, 4]) {
    estadoMod.registrarMensagemRobo(est, { msgId: `A${n}`, texto: `aviso ${n}`, agora: horas(24 + n) });
  }
  estadoMod.registrarMensagemRobo(est, { msgId: 'REL', texto: 'relatório', agora: horas(29) });
  estadoMod.vincularMensagemRobo(est, { msgId: 'REL', conversaId: 'AB2C', agora: horas(29) });
  assert.deepEqual(estadoMod.listarAvisosRecentes(est, horas(30)).map((a) => a.texto), ['aviso 2', 'aviso 3', 'aviso 4']);
});

test('resumos paralelos são consumidos uma vez', () => {
  const est = comConversa();
  estadoMod.adicionarResumoParalelo(est, { id: 'AB2C', autor: 'Wesley', pergunta: 'p?', resposta: 'r.' });
  assert.deepEqual(estadoMod.consumirResumosParalelos(est, 'AB2C'), [
    { autor: 'Wesley', pergunta: 'p?', resposta: 'r.' },
  ]);
  assert.deepEqual(estadoMod.consumirResumosParalelos(est, 'AB2C'), []);
});
