'use strict';
// Quem fala com o vigia nunca fica sem resposta: sessão perdida, erro inesperado, limite e reinício.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const estadoMod = require('../lib/estado.cjs');
const { criarConversador } = require('../lib/conversa.cjs');
const { criarLimitesClaude } = require('../lib/limites_claude.cjs');
const { montarChamadaConversa } = require('../lib/conversa_claude.cjs');
const { recuperarConversasInterrompidas } = require('../publicador.cjs');
const vigiaModulo = require('../vigia.cjs');

const AGORA = new Date('2026-12-16T19:36:00.000Z');
const RELATORIO = { sintoma: 'Repetiu a pergunta.', causa: 'Não lembrava da resposta.', branch: 'vigia/caso-1' };

function ok(relatorio, extra = {}) {
  return { ok: true, relatorio, custoUsd: 0.1, sessionId: 'sess-nova', ...extra };
}

function criarAmbiente({ respostas = [], opcoes = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-conversa-rec-'));
  const estadoArquivo = path.join(dir, 'estado.json');
  estadoMod.atualizarEstado(estadoArquivo, (est) => {
    estadoMod.criarCorrecao(est, {
      assinatura: 'salon:timeout', tenant: 'salon', branch: 'vigia/caso-1', base: 'f'.repeat(40),
      commit: 'a'.repeat(40), workflows: ['wf0'], agora: AGORA, gerarCodigo: () => 'AB2C',
    });
    estadoMod.registrarConversa(est, {
      id: 'AB2C', tipo: 'caso', codigo: 'AB2C', sessionId: 'sess-velha', worktree: path.join(dir, 'wt'),
      branch: 'vigia/caso-1', base: 'f'.repeat(40), tenant: 'salon', assinatura: 'salon:timeout', relatorio: RELATORIO, agora: AGORA,
    });
    estadoMod.vincularMensagemRobo(est, { msgId: 'R0', conversaId: 'AB2C', agora: AGORA });
  });
  const envios = [];
  const chamadas = [];
  const fila = [...respostas];
  const deps = {
    estadoArquivo,
    estadoMod,
    grupoJid: 'grupo@g.us',
    whatsapp: { enviarTexto: async (_jid, texto, envio = {}) => { envios.push({ texto, citar: envio.citar }); return { id: `R${envios.length}` }; } },
    limites: { adquirir: async () => () => {}, reservar: () => ({ ok: true, confirmar: () => {} }), reservado: () => 0 },
    montarChamadaConversa: (params) => params,
    executarClaude: async (chamada, execucao) => {
      chamadas.push(chamada);
      const proxima = fila.shift();
      return typeof proxima === 'function' ? proxima(chamada, execucao) : proxima;
    },
    montarRetrato: async () => ({}),
    resolverCommit: async () => 'b'.repeat(40),
    calcularWorkflowsAfetados: async () => ['wf1'],
    prepararWorktreeGeral: async () => ({ worktree: '/w/geral' }),
    gerarCodigo: () => 'CD3E',
    agora: () => AGORA,
    ...opcoes,
  };
  return { deps, envios, chamadas, conversador: criarConversador(deps), lerEstado: () => estadoMod.carregarEstado(estadoArquivo) };
}

function msg(texto, extra = {}) {
  return { tipo: 'conversa', autor: { nome: 'João', numero: '5521900000001' }, texto, msgId: `M-${texto}`, citadaId: 'R0', mencionaRobo: false, ...extra };
}

async function conversar(amb, ...mensagens) {
  for (const m of mensagens) await amb.conversador.receber(m);
  await amb.conversador.aguardarOcioso();
}

test('sessão perdida num deploy: recomeça sozinha a partir do relatório, sem a pessoa perceber', async () => {
  const amb = criarAmbiente({
    respostas: [{ ok: false, motivo: 'sessao_perdida' }, ok({ resposta: 'Era memória da conversa.', acao: 'nenhuma' })],
  });
  await conversar(amb, msg('por quê?'));
  assert.equal(amb.chamadas.length, 2);
  assert.equal(amb.chamadas[1].sessionId, null);
  assert.deepEqual(amb.chamadas[1].contextoCaso.relatorio, RELATORIO);
  assert.equal(amb.envios.at(-1).texto, 'Era memória da conversa.');
  assert.equal(amb.lerEstado().conversas.AB2C.sessionId, 'sess-nova');
});

test('prompt sem sessão leva o relatório do caso, e ajuste sem sessão exige esse contexto', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-prompt-'));
  const base = { worktree: dir, tetoUsd: 1, env: { PATH: '/bin' }, vigiaHome: dir, repoDir: dir, gitCommonDir: dir, instrucaoAjuste: 'x', pedidoPor: 'João' };
  assert.throws(() => montarChamadaConversa({ ...base, modo: 'ajuste' }), /sessionId/);
  const chamada = montarChamadaConversa({ ...base, modo: 'ajuste', contextoCaso: { codigo: 'AB2C', relatorio: RELATORIO } });
  assert.match(chamada.args[1], /Repetiu a pergunta\./);
  assert.equal(chamada.args.includes('--resume'), false);
  chamada.limpar();
});

test('a pasta do caso é recriada antes de chamar o Claude', async () => {
  const ordem = [];
  const amb = criarAmbiente({
    respostas: [() => { ordem.push('claude'); return ok({ resposta: 'ok', acao: 'nenhuma' }); }],
    opcoes: { garantirWorktree: async (conversa) => { ordem.push(`pasta:${conversa.branch}`); } },
  });
  await conversar(amb, msg('e aí?'));
  assert.deepEqual(ordem, ['pasta:vigia/caso-1', 'claude']);
});

test('erro inesperado responde a pessoa e não derruba as mensagens que esperavam', async () => {
  let falhar;
  const amb = criarAmbiente({
    respostas: [
      () => new Promise((_resolve, reject) => { falhar = () => reject(new Error('EIO interno')); }),
      ok({ resposta: 'segunda respondida', acao: 'nenhuma' }),
    ],
  });
  await amb.conversador.receber(msg('primeira'));
  while (!falhar) await new Promise((r) => setImmediate(r));
  await amb.conversador.receber(msg('segunda'));
  falhar();
  await amb.conversador.aguardarOcioso();
  const textos = amb.envios.map((e) => e.texto);
  const aviso = amb.envios.find((e) => /não consegui responder/.test(e.texto));
  assert.equal(aviso.citar.id, 'M-primeira');
  assert.equal(textos.at(-1), 'segunda respondida');
  assert.equal(textos.some((t) => /EIO/.test(t)), false);
});

test('limite na conversa: diz a hora da volta e a rodada seguinte não repete o aviso', async () => {
  const amb = criarAmbiente({ respostas: [
    { ok: false, motivo: 'limite_plano', voltaEm: '2026-12-16T22:00:00.000Z' },
    ok({ resposta: 'voltei', acao: 'nenhuma' }),
  ] });
  await conversar(amb, msg('oi'));
  assert.match(amb.envios.at(-1).texto, /hoje às 19h/);
  assert.equal(amb.lerEstado().pausaClaude.ate, '2026-12-16T22:00:00.000Z');
  // Se o Claude responder antes da hora, a pausa acaba e as investigações voltam.
  await conversar(amb, msg('e agora?'));
  assert.equal(amb.envios.at(-1).texto, 'voltei');
  assert.equal(amb.lerEstado().pausaClaude, undefined);
});

test('saldo reservado por uma análise em andamento não vira "acabou por hoje"', async () => {
  const limites = criarLimitesClaude({ tetoDiaUsd: 10, margem: 2, lerCustoDoDia: () => 0 });
  limites.reservar(5);
  const amb = criarAmbiente({ opcoes: { limites } });
  await conversar(amb, msg('oi'));
  assert.equal(amb.chamadas.length, 0);
  assert.match(amb.envios.at(-1).texto, /no meio de outra análise/);
});

test('ajuste prometido e sem saldo no dia sempre é explicado, mesmo com o aviso de gasto já dado', async () => {
  const limites = { adquirir: async () => () => {}, reservar: (usd) => ({ ok: usd <= 1, temporario: false, confirmar: () => {} }), reservado: () => 0 };
  const vouAjustar = () => ok({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' });
  const amb = criarAmbiente({ respostas: [vouAjustar(), vouAjustar()], opcoes: { limites } });
  await conversar(amb, msg('ajusta'));
  assert.match(amb.envios.at(-1).texto, /hoje[\s\S]*AB2C continua valendo/);
  await conversar(amb, msg('ajusta de novo'));
  assert.match(amb.envios.at(-1).texto, /hoje[\s\S]*AB2C continua valendo/);
});

test('ajuste que não ficou seguro é descartado dizendo isso, e não que nada mudou', async () => {
  const amb = criarAmbiente({ respostas: [
    ok({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }),
    ok({ tipo: 'correcao', precisa_humano: false, branch: 'vigia/caso-1', gemini_real: 'reprovado', causa: 'Na simulação ela ainda repetiu.' }),
  ] });
  await conversar(amb, msg('ajusta'));
  assert.match(amb.envios.at(-1).texto, /descartei[\s\S]*Na simulação ela ainda repetiu\.[\s\S]*AB2C continua valendo/);
  assert.equal(amb.lerEstado().correcoes.length, 1);
});

test('estado ilegível: quem chamou o robô recebe resposta; conversa entre pessoas é ignorada', async () => {
  const amb = criarAmbiente();
  fs.writeFileSync(amb.deps.estadoArquivo, '{quebrado');
  await conversar(amb, msg('entre nós', { citadaId: 'OUTRA' }));
  assert.equal(amb.envios.length, 0);
  await conversar(amb, msg('oi', { citadaId: null, mencionaRobo: true }));
  assert.equal(amb.envios.length, 1);
  assert.match(amb.envios[0].texto, /não consegui responder/);
});

test('ajuste sem branch no relatório explica o motivo em vez de acusar mudança fora do lugar', async () => {
  const amb = criarAmbiente({ respostas: [
    ok({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }),
    ok({ tipo: 'sem_acao', precisa_humano: false, branch: null, causa: 'O comportamento já é o combinado.' }),
  ] });
  await conversar(amb, msg('ajusta'));
  assert.match(amb.envios.at(-1).texto, /O comportamento já é o combinado\.[\s\S]*AB2C continua valendo/);
  assert.equal(amb.lerEstado().correcoes[0].status, 'pendente');
});

test('reinício no meio da resposta: na subida, pede para a pessoa mandar de novo', async () => {
  let soltar;
  const amb = criarAmbiente({ respostas: [() => new Promise((resolve) => { soltar = resolve; })] });
  await amb.conversador.receber(msg('demora'));
  while (!soltar) await new Promise((r) => setImmediate(r));

  // Outro processo sobe com o mesmo estado, como depois de um deploy.
  const avisos = [];
  const whatsapp = { enviarTexto: async (_g, texto, envio) => { avisos.push({ texto, envio }); return { id: 'X' }; } };
  // Mesmo relógio fixo da conversa: com o relógio real, a mensagem envelhecia e o teste quebrava com o tempo.
  const opcoes = { estadoArquivo: amb.deps.estadoArquivo, grupoJid: 'g', whatsapp, agora: () => AGORA };
  await recuperarConversasInterrompidas(opcoes);
  await recuperarConversasInterrompidas(opcoes);
  assert.equal(avisos.length, 1);
  assert.match(avisos[0].texto, /manda(r)? de novo/);
  assert.equal(avisos[0].envio.citar.id, 'M-demora');

  soltar(ok({ resposta: 'pronto', acao: 'nenhuma' }));
  await amb.conversador.aguardarOcioso();
  await recuperarConversasInterrompidas(opcoes);
  assert.equal(avisos.length, 1, 'resposta entregue não deixa pendência');
});

test('pasta perdida no deploy: git recria a geral do dia e a do caso no mesmo lugar', async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-pastas-'));
  const repoDir = path.join(raiz, 'repo');
  const worktreesDir = path.join(raiz, 'worktrees');
  fs.mkdirSync(repoDir, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repoDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'base');
  git('tag', 'no-ar/wf1');
  const caso = path.join(worktreesDir, 'vigia_caso-1');
  git('worktree', 'add', '-q', '-b', 'vigia/caso-1', caso);

  const deps = vigiaModulo.montarDependenciasConversa({
    ...process.env,
    SUPABASE_URL: 'https://supa.local', SUPABASE_SERVICE_ROLE_KEY: 'supa-key-1234',
    N8N_BASE_URL: 'https://n8n.local', N8N_API_KEY: 'n8n-key-1234',
    EVOLUTION_BASE_URL: 'https://evo.local', EVOLUTION_API_KEY: 'evo-key-1234', EVOLUTION_INSTANCE: 'vigia',
    NORIA_VIGIA_GRUPO_JID: '120363000000@g.us', NORIA_VIGIA_HOME: path.join(raiz, 'home'),
    NORIA_VIGIA_REPO_DIR: repoDir, NORIA_VIGIA_WORKTREES_DIR: worktreesDir,
  }, { agora: () => AGORA, prepararWorktreeImpl: () => ({}) });
  const { worktree: geral } = await deps.prepararWorktreeGeral();

  // O deploy apaga a pasta temporária, mas o clone no volume continua lembrando dela.
  fs.rmSync(worktreesDir, { recursive: true, force: true });
  await deps.garantirWorktree({ tipo: 'geral', worktree: geral });
  await deps.garantirWorktree({ tipo: 'caso', worktree: caso, branch: 'vigia/caso-1' });
  assert.ok(fs.existsSync(path.join(geral, '.git')));
  assert.ok(fs.existsSync(path.join(caso, '.git')));
  assert.equal(execFileSync('git', ['branch', '--show-current'], { cwd: caso, encoding: 'utf8' }).trim(), 'vigia/caso-1');
  fs.rmSync(raiz, { recursive: true, force: true });
});
