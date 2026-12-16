'use strict';
// O mesmo problema gera um aviso só: rodadas seguidas com estado real, como no serviço.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const estadoMod = require('../lib/estado.cjs');
const coletaReal = require('../lib/coleta.cjs');
const { criarLimitesClaude } = require('../lib/limites_claude.cjs');
const { executarChecagem } = require('../lib/checagem.cjs');

const RODADA_MS = 45 * 60 * 1000;

function relatorioOk(params) {
  return {
    tenant: params.tenant, sintoma: 's', causa: 'c', detalhe_tecnico: 'd', contexto: 'x', tipo: 'sem_acao',
    pergunta: null, correcao_resumo: null, arquivos: [], testes: '', gemini_real: 'nao_rodado', workflows: [],
    branch: null, precisa_humano: false,
  };
}

// Vigia com relógio próprio; `responder(params, n)` decide o que o Claude devolve na n-ésima chamada.
function criarVigia({ casos = ['arte_bronze:e1', 'joyeria:e2'], responder, inicio = '2026-12-16T18:51:00.000Z', extras = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-repetidos-'));
  const relogio = { agora: new Date(inicio) };
  const mensagens = [];
  const logs = [];
  const chamadas = [];
  const deps = {
    estadoArquivo: path.join(dir, 'estado.json'),
    travaArquivo: path.join(dir, 'vigia.lock'),
    supabase: {},
    n8n: {},
    whatsapp: { enviarTexto: async (grupo, texto) => { mensagens.push(texto); return { id: `R${mensagens.length}` }; } },
    grupoJid: 'grupo@g.us',
    agora: () => relogio.agora,
    aoLog: (msg) => logs.push(msg),
    coleta: {
      coletarErros: async () => ({
        ocorrencias: casos.map((assinatura) => ({
          origem: 'evento', tenant: assinatura.split(':')[0], assinatura, quando: relogio.agora, detalhe: {},
        })),
        truncado: false,
        ateQuando: null,
      }),
      agruparPorAssinatura: coletaReal.agruparPorAssinatura,
    },
    marcas: { lerMarca: () => 'aaaa1111', listarMarcas: () => ({ 'no-ar/wf': 'aaaa1111' }) },
    atualizarCopiaSimulador: async () => {},
    prepararWorktree: async ({ base, branch }) => ({ worktree: path.join(dir, 'wt'), branch, base, limpar: () => {} }),
    prepararPacote: async () => path.join(dir, 'pacote.json'),
    calcularWorkflowsAfetados: async () => [],
    resolverCommit: async () => 'a'.repeat(40),
    investigador: async (params) => {
      chamadas.push(params);
      return responder(params, chamadas.length);
    },
    ...extras,
  };
  return {
    deps, mensagens, logs, chamadas, relogio,
    lerEstado: () => estadoMod.carregarEstado(deps.estadoArquivo),
    async rodadas(n) {
      for (let i = 0; i < n; i += 1) {
        await executarChecagem(deps);
        relogio.agora = new Date(relogio.agora.getTime() + RODADA_MS);
      }
    },
  };
}

test('limite do Claude: um aviso só até ele liberar, e nenhuma tentativa no meio', async () => {
  const limite = { ok: false, motivo: 'limite_plano', detalhe: 'limit', voltaEm: '2026-12-16T22:00:00.000Z' };
  const vigia = criarVigia({
    responder: (params, n) => (n === 1 ? limite : { ok: true, relatorio: relatorioOk(params), custoUsd: 0.5 }),
  });
  // 15:51, 16:36, 17:21, 18:06 e 18:51 em Brasília: as rodadas do print.
  await vigia.rodadas(5);
  assert.equal(vigia.mensagens.length, 1);
  assert.match(vigia.mensagens[0], /hoje às 19h/);
  assert.equal(vigia.chamadas.length, 1);

  // 19:36: o limite liberou, então ela retoma sozinha os dois casos que esperavam.
  await vigia.rodadas(1);
  assert.equal(vigia.chamadas.length, 3);
  assert.equal(vigia.mensagens.length, 3);
});

test('limite sem hora de volta: tenta de novo calada, sem repetir o aviso', async () => {
  const vigia = criarVigia({ responder: () => ({ ok: false, motivo: 'limite_plano', detalhe: 'limit' }) });
  await vigia.rodadas(6);
  assert.equal(vigia.mensagens.length, 1);
  assert.equal(vigia.chamadas.length, 6, 'uma tentativa por rodada, sem insistir no segundo caso');
});

test('problema geral (sem acesso, instalação): avisa uma vez por dia e não culpa o caso', async () => {
  for (const motivo of ['sem_acesso', 'configuracao']) {
    const vigia = criarVigia({ responder: () => ({ ok: false, motivo, detalhe: 'x' }) });
    await vigia.rodadas(6);
    assert.equal(vigia.mensagens.length, 1, motivo);
    assert.equal(vigia.chamadas.length, 6, motivo);
    // O caso continua na fila: a falha não é dele.
    assert.equal(estadoMod.listarAssinaturasPendentes(vigia.lerEstado()).length, 2, motivo);
  }
});

test('Claude instável: espera calada e só avisa se durar três rodadas', async () => {
  const passageiro = criarVigia({
    casos: ['arte_bronze:e1'],
    responder: (params, n) => (n <= 2 ? { ok: false, motivo: 'instavel' } : { ok: true, relatorio: relatorioOk(params) }),
  });
  await passageiro.rodadas(2);
  assert.equal(passageiro.mensagens.length, 0);
  await passageiro.rodadas(1);
  assert.equal(passageiro.mensagens.length, 1, 'só o relatório');

  const duradouro = criarVigia({ responder: () => ({ ok: false, motivo: 'instavel' }) });
  await duradouro.rodadas(8);
  assert.equal(duradouro.mensagens.length, 1);
});

test('caso que sempre falha: avisa na primeira, desiste na terceira e para de gastar', async () => {
  const vigia = criarVigia({
    casos: ['arte_bronze:e1'],
    responder: () => ({ ok: false, motivo: 'json_invalido', detalhe: 'Relatório inválido: campo obrigatorio: branch', custoUsd: 1 }),
  });
  await vigia.rodadas(8);
  assert.equal(vigia.chamadas.length, 3);
  assert.equal(vigia.mensagens.length, 2);
  assert.match(vigia.mensagens[0], /tentar de novo/);
  assert.match(vigia.mensagens[1], /3 vezes/);
  // O motivo técnico fica no registro do serviço, nunca no grupo.
  assert.equal(vigia.mensagens.some((m) => /branch|inválido/i.test(m)), false);
  assert.ok(vigia.logs.some((l) => /campo obrigatorio: branch/.test(l)));
  assert.equal(estadoMod.custoDoDia(vigia.lerEstado(), new Date('2026-12-16T20:00:00.000Z')), 3);
});

test('correção desatualizada que não consegue ser refeita também sai da fila', async () => {
  const vigia = criarVigia({ casos: [], responder: () => ({ ok: false, motivo: 'falha' }) });
  estadoMod.atualizarEstado(vigia.deps.estadoArquivo, (est) => {
    const correcao = estadoMod.criarCorrecao(est, {
      assinatura: 'arte_bronze:e1', tenant: 'arte_bronze', branch: 'vigia/x', base: 'abc', commit: 'c'.repeat(40),
      workflows: ['wf'], agora: vigia.relogio.agora,
    });
    correcao.status = 'desatualizada';
  });
  await vigia.rodadas(6);
  assert.equal(vigia.chamadas.length, 3);
  assert.equal(vigia.mensagens.length, 2);
  assert.equal(vigia.lerEstado().correcoes[0].status, 'substituida');
});

test('análise morta por tempo conta o valor reservado no gasto do dia', async () => {
  const vigia = criarVigia({ casos: ['arte_bronze:e1'], responder: () => ({ ok: false, motivo: 'tempo' }) });
  await vigia.rodadas(1);
  assert.equal(estadoMod.custoDoDia(vigia.lerEstado(), new Date('2026-12-16T20:00:00.000Z')), 5);
});

test('teto do dia: um aviso por dia, com a hora certa em que libera', async () => {
  const vigia = criarVigia({ responder: () => { throw new Error('não devia investigar'); } });
  estadoMod.atualizarEstado(vigia.deps.estadoArquivo, (est) => {
    estadoMod.registrarCusto(est, { usd: 20, agora: vigia.relogio.agora });
  });
  await vigia.rodadas(5);
  assert.equal(vigia.mensagens.length, 1);
  assert.match(vigia.mensagens[0], /hoje às 21h/);
});

test('com a margem do serviço, o resto do dia vira um teto menor em vez de um erro', async () => {
  const vigia = criarVigia({
    casos: ['arte_bronze:e1'],
    responder: (params) => ({ ok: true, relatorio: relatorioOk(params), custoUsd: 1 }),
  });
  vigia.deps.limites = criarLimitesClaude({
    maxProcessos: 2, tetoDiaUsd: 20, margem: 2, lerCustoDoDia: () => estadoMod.custoDoDia(vigia.lerEstado(), vigia.relogio.agora),
  });
  estadoMod.atualizarEstado(vigia.deps.estadoArquivo, (est) => {
    estadoMod.registrarCusto(est, { usd: 12, agora: vigia.relogio.agora });
  });
  await vigia.rodadas(1);
  assert.equal(vigia.chamadas[0].tetoUsd, 4);
  assert.equal(vigia.mensagens.length, 1);
});

test('saldo tomado por uma conversa em andamento: espera a próxima rodada, calada', async () => {
  const vigia = criarVigia({ responder: () => { throw new Error('não devia investigar'); } });
  vigia.deps.limites = { margem: 2, reservado: () => 20, reservar: () => ({ ok: false }), adquirir: async () => () => {} };
  await vigia.rodadas(2);
  assert.equal(vigia.mensagens.length, 0);
});

test('o nome do cliente vem do cadastro e fica guardado para os outros avisos', async () => {
  const vigia = criarVigia({ casos: ['clinica_nubia_oficial:e1'], responder: () => ({ ok: false, motivo: 'tempo' }) });
  const coletar = vigia.deps.coleta.coletarErros;
  vigia.deps.coleta = {
    ...vigia.deps.coleta,
    coletarErros: async () => ({ ...(await coletar()), nomes: { clinica_nubia_oficial: 'NB Bronze' } }),
  };
  await vigia.rodadas(1);
  assert.match(vigia.mensagens[0], /NB Bronze/);
  assert.equal(vigia.lerEstado().nomesTenants.clinica_nubia_oficial, 'NB Bronze');
});
