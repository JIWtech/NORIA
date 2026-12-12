'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const estadoMod = require('../lib/estado.cjs');
const { limparConversas } = require('../lib/checagem.cjs');
const vigiaModulo = require('../vigia.cjs');

const T0 = new Date('2026-12-11T12:00:00.000Z');
const horas = (h) => new Date(T0.getTime() + h * 3600 * 1000);

function dirTemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-limpeza-'));
}

test('limparConversas remove worktree de conversa vencida e encerra', async () => {
  const dir = dirTemp();
  const estadoArquivo = path.join(dir, 'estado.json');
  estadoMod.atualizarEstado(estadoArquivo, (est) => {
    estadoMod.registrarConversa(est, {
      id: 'caso:vigia/a', tipo: 'caso', sessionId: 's', worktree: '/wt/a', branch: 'vigia/a', base: 'b', tenant: 't', agora: T0,
    });
    estadoMod.registrarConversa(est, {
      id: 'caso:vigia/b', tipo: 'caso', sessionId: 's', worktree: '/wt/b', branch: 'vigia/b', base: 'b', tenant: 't', agora: horas(20),
    });
  });

  const removidas = [];
  const total = await limparConversas({
    estadoArquivo,
    estadoMod,
    removerWorktree: async (caminho) => { removidas.push(caminho); },
    agora: () => horas(25),
  });

  assert.equal(total, 1);
  assert.deepEqual(removidas, ['/wt/a']);
  const est = estadoMod.carregarEstado(estadoArquivo);
  assert.equal(est.conversas['caso:vigia/a'].encerrada, 'vencida');
  assert.equal(est.conversas['caso:vigia/a'].worktreeRemovida, true);
  assert.equal(est.conversas['caso:vigia/b'].encerrada, null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('limparConversas remove a worktree de conversa já encerrada por desatualização', async () => {
  const dir = dirTemp();
  const estadoArquivo = path.join(dir, 'estado.json');
  estadoMod.atualizarEstado(estadoArquivo, (est) => {
    estadoMod.registrarConversa(est, {
      id: 'X', tipo: 'caso', sessionId: 's', worktree: '/wt/x', branch: 'vigia/x', base: 'b', tenant: 't', agora: T0,
    });
    estadoMod.encerrarConversa(est, { id: 'X', motivo: 'desatualizada' });
  });
  const removidas = [];
  await limparConversas({ estadoArquivo, estadoMod, removerWorktree: async (c) => { removidas.push(c); }, agora: () => horas(1) });
  assert.deepEqual(removidas, ['/wt/x']);
  assert.equal(estadoMod.carregarEstado(estadoArquivo).conversas.X.encerrada, 'desatualizada');

  // Segunda rodada não tenta remover de novo.
  await limparConversas({ estadoArquivo, estadoMod, removerWorktree: async (c) => { removidas.push(c); }, agora: () => horas(2) });
  assert.deepEqual(removidas, ['/wt/x']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('falha ao remover uma worktree não impede as outras e tenta de novo depois', async () => {
  const dir = dirTemp();
  const estadoArquivo = path.join(dir, 'estado.json');
  estadoMod.atualizarEstado(estadoArquivo, (est) => {
    for (const id of ['A', 'B']) {
      estadoMod.registrarConversa(est, {
        id, tipo: 'caso', sessionId: 's', worktree: `/wt/${id}`, branch: `vigia/${id}`, base: 'b', tenant: 't', agora: T0,
      });
    }
  });
  const removidas = [];
  await limparConversas({
    estadoArquivo,
    estadoMod,
    removerWorktree: async (c) => {
      if (c === '/wt/A') throw new Error('ocupada');
      removidas.push(c);
    },
    agora: () => horas(30),
    aoLog: () => {},
  });
  assert.deepEqual(removidas, ['/wt/B']);
  const est = estadoMod.carregarEstado(estadoArquivo);
  assert.notEqual(est.conversas.A.worktreeRemovida, true);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('dependências da conversa: worktree geral na marca no ar, limites repassados e sinal até o investigar', async () => {
  const raiz = dirTemp();
  const repoDir = path.join(raiz, 'repo');
  const worktreesDir = path.join(raiz, 'worktrees');
  fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
  const SHA_MARCA = '1'.repeat(40);
  const comandos = [];
  const git = (args) => {
    comandos.push(args);
    if (args[0] === 'for-each-ref') return `no-ar/wf1 ${SHA_MARCA}\n`;
    return '';
  };
  const limites = { adquirir: async () => () => {}, reservar: () => ({ ok: true }), reservado: () => 0 };
  let investigarRecebeu = null;
  const env = {
    SUPABASE_URL: 'https://supa.local',
    SUPABASE_SERVICE_ROLE_KEY: 'supa-key-1234',
    N8N_BASE_URL: 'https://n8n.local',
    N8N_API_KEY: 'n8n-key-1234',
    EVOLUTION_BASE_URL: 'https://evo.local',
    EVOLUTION_API_KEY: 'evo-key-1234',
    EVOLUTION_INSTANCE: 'vigia',
    NORIA_VIGIA_GRUPO_JID: '120363000000@g.us',
    NORIA_VIGIA_REPO_DIR: repoDir,
    NORIA_VIGIA_WORKTREES_DIR: worktreesDir,
    NORIA_VIGIA_TETO_CONVERSA_USD: '0.5',
  };
  const deps = vigiaModulo.montarDependenciasConversa(env, {
    git,
    limites,
    agora: () => new Date('2026-12-12T02:00:00.000Z'),
    investigarImpl: async (params) => { investigarRecebeu = params; return { ok: true }; },
  });

  assert.equal(vigiaModulo.montarDependencias(env, { git, limites }).limites, limites);
  assert.equal(deps.limites, limites);
  assert.equal(deps.tetoConversaUsd, 0.5);

  const { worktree } = await deps.prepararWorktreeGeral();
  assert.equal(worktree, path.join(worktreesDir, 'geral-2026-12-11'));
  assert.deepEqual(comandos.at(-1), ['worktree', 'add', '--detach', worktree, SHA_MARCA]);

  const sinal = new AbortController().signal;
  const validar = () => ({ ok: true, erros: [] });
  await deps.executarClaude({ comando: 'claude', args: [], modo: 'pergunta' }, { signal: sinal, validar });
  assert.equal(investigarRecebeu.signal, sinal);
  assert.equal(investigarRecebeu.validar, validar);
  fs.rmSync(raiz, { recursive: true, force: true });
});

test('removerWorktree recusa caminho fora de worktreesDir', async () => {
  const raiz = dirTemp();
  const repoDir = path.join(raiz, 'repo');
  const worktreesDir = path.join(raiz, 'worktrees');
  fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
  fs.mkdirSync(path.join(worktreesDir, 'vigia_x'), { recursive: true });
  const comandos = [];
  const deps = vigiaModulo.montarDependencias(
    {
      SUPABASE_URL: 'https://supa.local',
      SUPABASE_SERVICE_ROLE_KEY: 'supa-key-1234',
      N8N_BASE_URL: 'https://n8n.local',
      N8N_API_KEY: 'n8n-key-1234',
      EVOLUTION_BASE_URL: 'https://evo.local',
      EVOLUTION_API_KEY: 'evo-key-1234',
      EVOLUTION_INSTANCE: 'vigia',
      NORIA_VIGIA_GRUPO_JID: '120363000000@g.us',
      NORIA_VIGIA_REPO_DIR: repoDir,
      NORIA_VIGIA_WORKTREES_DIR: worktreesDir,
    },
    { git: (args) => { comandos.push(args); return ''; } },
  );

  await assert.rejects(() => deps.removerWorktree(repoDir), /fora/);
  await assert.rejects(() => deps.removerWorktree(path.join(worktreesDir, '..', 'repo')), /fora/);
  await assert.rejects(() => deps.removerWorktree(worktreesDir), /fora/);
  assert.equal(comandos.length, 0);

  await deps.removerWorktree(path.join(worktreesDir, 'vigia_x'));
  assert.deepEqual(comandos, [['worktree', 'remove', '--force', path.join(worktreesDir, 'vigia_x')]]);
  assert.equal(fs.existsSync(path.join(worktreesDir, 'vigia_x')), false);
  fs.rmSync(raiz, { recursive: true, force: true });
});
