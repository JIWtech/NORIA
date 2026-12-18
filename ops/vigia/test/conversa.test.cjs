'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const estadoMod = require('../lib/estado.cjs');
const { criarConversador } = require('../lib/conversa.cjs');

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_BASE = 'f'.repeat(40);
const AGORA = new Date('2026-12-11T15:00:00.000Z');
const TEXTO_VENCIDA = 'Essa conversa já encerrou. Pra continuar o assunto, é só me mencionar no grupo.';
const TEXTO_DESATUALIZADA =
  'Outra correção entrou no ar e mexeu na mesma parte desse caso. Vou analisar de novo em cima da versão nova e mando outro código.';
const TEXTO_TETO = '⏸️ Já gastei o que podia por hoje. Volto a conversar hoje às 21h. Publicar e recusar continuam funcionando.';

function adiado() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

async function ate(condicao, voltas = 500) {
  for (let i = 0; i < voltas; i += 1) {
    if (condicao()) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error('condição não alcançada');
}

function respostaOk(relatorio, extra = {}) {
  return { ok: true, relatorio, custoUsd: 0.1, sessionId: 'sess-nova', ...extra };
}

function relatorioAjuste() {
  return { tipo: 'correcao', precisa_humano: false, branch: 'vigia/caso-1', gemini_real: 'aprovado', tenant: 'salon' };
}

// Ambiente com estado real em arquivo, uma correção AB2C e a conversa do caso ligada à mensagem R0.
function criarAmbiente({ respostas = [], limites, agora = AGORA, semConversa = false, opcoes = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-conversa-'));
  const estadoArquivo = path.join(dir, 'estado.json');
  estadoMod.atualizarEstado(estadoArquivo, (est) => {
    estadoMod.criarCorrecao(est, {
      assinatura: 'salon:timeout', tenant: 'salon', branch: 'vigia/caso-1', base: SHA_BASE,
      commit: SHA_A, workflows: ['wf0'], agora, gerarCodigo: () => 'AB2C',
    });
    if (!semConversa) {
      estadoMod.registrarConversa(est, {
        id: 'AB2C', tipo: 'caso', codigo: 'AB2C', sessionId: 'sess-1', worktree: '/w/caso',
        branch: 'vigia/caso-1', base: SHA_BASE, tenant: 'salon', assinatura: 'salon:timeout', agora,
      });
      estadoMod.vincularMensagemRobo(est, { msgId: 'R0', conversaId: 'AB2C', agora });
    }
  });

  const envios = [];
  const chamadas = [];
  const retratos = [];
  const fila = [...respostas];
  let contadorId = 0;
  const geral = [];

  const deps = {
    estadoArquivo,
    estadoMod,
    grupoJid: 'grupo@g.us',
    whatsapp: {
      enviarTexto: async (jid, texto, opcoesEnvio = {}) => {
        contadorId += 1;
        envios.push({ jid, texto, citar: opcoesEnvio.citar || null });
        return { id: `R${contadorId}` };
      },
    },
    limites: limites || {
      adquirir: async () => () => {},
      reservar: () => ({ ok: true, confirmar: () => {}, cancelar: () => {} }),
      reservado: () => 0,
    },
    montarChamadaConversa: (params) => ({ ...params, limpar: () => {} }),
    executarClaude: async (chamada, opcoesExec) => {
      chamadas.push({ chamada, signal: opcoesExec.signal });
      const proxima = fila.shift();
      if (typeof proxima === 'function') return proxima(chamada, opcoesExec);
      if (!proxima) throw new Error('sem resposta programada');
      return proxima;
    },
    montarRetrato: async (params) => {
      retratos.push(params);
      if (params.slug === 'xyz') {
        const erro = new Error('desconhecido');
        erro.code = 'TENANT_DESCONHECIDO';
        throw erro;
      }
      return { tenant: params.slug, conversasPorDia: { '2026-12-11': 3 } };
    },
    resolverCommit: async () => SHA_B,
    calcularWorkflowsAfetados: async () => ['wf1'],
    formatarMensagem: ({ correcao, pedidoPor }) => `REL ${correcao.codigo} pedido por ${pedidoPor}`,
    gerarCodigo: () => 'CD3E',
    prepararWorktreeGeral: async () => {
      geral.push(true);
      return { worktree: '/w/geral' };
    },
    segredos: [],
    tetoConversaUsd: 1,
    tetoAjusteUsd: 5,
    agora: () => agora,
    aoLog: () => {},
    ...opcoes,
  };

  const conversador = criarConversador(deps);
  const lerEstado = () => estadoMod.carregarEstado(estadoArquivo);
  return { conversador, envios, chamadas, retratos, geral, lerEstado, deps };
}

function msg(texto, extra = {}) {
  return {
    tipo: 'conversa',
    autor: { nome: 'João', numero: '5521900000001' },
    texto,
    msgId: `M-${texto}`,
    citadaId: 'R0',
    mencionaRobo: false,
    ...extra,
  };
}

test('1. roteamento: citação vai ao caso, menção vai à geral do dia, citação desconhecida é ignorada', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'oi caso', acao: 'nenhuma' }),
      respostaOk({ resposta: 'oi geral', acao: 'nenhuma' }, { sessionId: 'sess-geral' }),
    ],
    agora: new Date('2026-12-12T02:00:00.000Z'),
  });
  await amb.conversador.receber(msg('sobre o caso'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas[0].chamada.sessionId, 'sess-1');
  assert.equal(amb.chamadas[0].chamada.worktree, '/w/caso');

  await amb.conversador.receber(msg('como está o salon?', { citadaId: null, mencionaRobo: true }));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.geral.length, 1);
  assert.equal(amb.chamadas[1].chamada.worktree, '/w/geral');
  assert.equal(amb.chamadas[1].chamada.sessionId, null);
  const conversaGeral = amb.lerEstado().conversas['geral:2026-12-11'];
  assert.equal(conversaGeral.tipo, 'geral');
  assert.equal(conversaGeral.sessionId, 'sess-geral');

  const antes = amb.envios.length;
  await amb.conversador.receber(msg('cita outra coisa', { citadaId: 'DESCONHECIDA' }));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.envios.length, antes);
  assert.equal(amb.chamadas.length, 2);
});

test('responder a um aviso do robô, sem mencionar, abre a conversa geral com o aviso citado', async () => {
  const aviso = '⚠️ O que está no ar no n8n não bate com o código do dev';
  const ok = () => respostaOk({ resposta: 'Certo, desconsiderei.', acao: 'nenhuma' });
  const amb = criarAmbiente({ respostas: [ok(), ok(), ok()] });

  // Aviso antigo, sem registro no estado: reconhecido por quem escreveu a mensagem citada.
  await amb.conversador.receber(msg('desconsidera', { citadaId: 'ANTIGO', citaRobo: true, textoCitado: aviso }));
  await amb.conversador.aguardarOcioso();
  assert.deepEqual(amb.chamadas[0].chamada.mensagens, [
    { nome: 'João', texto: 'desconsidera', citado: aviso, citaRobo: true },
  ]);
  assert.equal(amb.lerEstado().conversas['geral:2026-12-11'].tipo, 'geral');

  // Aviso registrado no envio: reconhecido mesmo sem o ID do robô na configuração.
  estadoMod.atualizarEstado(amb.deps.estadoArquivo, (est) => {
    estadoMod.registrarMensagemRobo(est, { msgId: 'AVISO', texto: aviso, agora: AGORA });
  });
  await amb.conversador.receber(msg('e esse?', { citadaId: 'AVISO', textoCitado: aviso }));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas[1].chamada.mensagens[0].citaRobo, true);

  // Menção sem citar nada: a IA recebe os últimos avisos do grupo.
  await amb.conversador.receber(msg('desconsidera, já arrumei', { citadaId: null, mencionaRobo: true }));
  await amb.conversador.aguardarOcioso();
  assert.deepEqual(amb.chamadas[2].chamada.avisosRecentes.map((a) => a.texto), [aviso]);
});

test('2. conversa vencida ou desatualizada recebe o texto fixo sem chamar o claude', async () => {
  const amb = criarAmbiente();
  estadoMod.atualizarEstado(amb.deps.estadoArquivo, (est) => {
    estadoMod.encerrarConversa(est, { id: 'AB2C', motivo: 'desatualizada' });
  });
  await amb.conversador.receber(msg('e aí?'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.envios[0].texto, TEXTO_DESATUALIZADA);

  estadoMod.atualizarEstado(amb.deps.estadoArquivo, (est) => {
    est.conversas.AB2C.encerrada = null;
    est.conversas.AB2C.ultimaEm = new Date(AGORA.getTime() - 25 * 3600 * 1000).toISOString();
  });
  await amb.conversador.receber(msg('e agora?'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.envios[1].texto, TEXTO_VENCIDA);
  assert.equal(amb.chamadas.length, 0);
});

test('3. conversa livre envia vendo citando e roda a pergunta com prioridade alta e teto da conversa', async () => {
  const eventos = [];
  const amb = criarAmbiente({
    respostas: [respostaOk({ resposta: 'ok', acao: 'nenhuma' })],
    limites: {
      adquirir: async (p) => { eventos.push(`adquirir:${p}`); return () => {}; },
      reservar: (usd) => { eventos.push(`reservar:${usd}`); return { ok: true, confirmar: () => {}, cancelar: () => {} }; },
      reservado: () => 0,
    },
  });
  await amb.conversador.receber(msg('por que?'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.envios[0].texto, '🔎 vendo…');
  assert.deepEqual(amb.envios[0].citar, { id: 'M-por que?', texto: 'por que?' });
  assert.deepEqual(eventos, ['reservar:1', 'adquirir:alta']);
  assert.equal(amb.chamadas[0].chamada.modo, 'pergunta');
  assert.equal(amb.chamadas[0].chamada.tetoUsd, 1);
  assert.deepEqual(amb.chamadas[0].chamada.mensagens, [{ nome: 'João', texto: 'por que?' }]);
});

test('4. resposta nenhuma sai mascarada, citando, vinculada, com custo e sessão gravados', async () => {
  const amb = criarAmbiente({
    respostas: [respostaOk({ resposta: 'liga pro 5521994037741 que resolve', acao: 'nenhuma' }, { custoUsd: 0.25 })],
  });
  await amb.conversador.receber(msg('o que faço?'));
  await amb.conversador.aguardarOcioso();
  const resposta = amb.envios[1];
  assert.equal(/5521994037741/.test(resposta.texto), false);
  assert.match(resposta.texto, /liga pro/);
  assert.equal(resposta.citar.id, 'M-o que faço?');
  const est = amb.lerEstado();
  assert.equal(est.mensagensRobo.R2.conversaId, 'AB2C');
  assert.equal(estadoMod.custoDoDia(est, AGORA), 0.25);
  assert.equal(est.conversas.AB2C.sessionId, 'sess-nova');
});

test('5. precisa_retrato monta o retrato e pergunta de novo uma vez; tenant desconhecido responde direto', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou olhar', acao: 'precisa_retrato', tenant: 'salon', periodo_horas: 48 }, { sessionId: 'sess-r1' }),
      respostaOk({ resposta: 'de novo?', acao: 'precisa_retrato', tenant: 'salon' }, { sessionId: 'sess-r2' }),
      respostaOk({ resposta: 'vou olhar', acao: 'precisa_retrato', tenant: 'xyz' }),
    ],
  });
  await amb.conversador.receber(msg('como está o salon?'));
  await amb.conversador.aguardarOcioso();
  assert.deepEqual(amb.retratos[0], { slug: 'salon', periodoHoras: 48 });
  assert.equal(amb.chamadas.length, 2);
  assert.equal(amb.chamadas[1].chamada.sessionId, 'sess-r1');
  assert.equal(amb.chamadas[1].chamada.retrato.tenant, 'salon');
  assert.equal(amb.envios.at(-1).texto, 'de novo?');

  await amb.conversador.receber(msg('e o xyz?'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas.length, 3);
  assert.equal(amb.envios.at(-1).texto, '🤔 Não achei nenhum cliente chamado "Xyz". Como é o nome dele no painel?');
});

test('6a. ajustar no caso cria correção nova presa ao commit novo e substitui a antiga', async () => {
  let statusDuranteAjuste = null;
  const eventos = [];
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar, leva uns minutos', acao: 'ajustar', instrucao_ajuste: 'fazer pela EXT' }, { sessionId: 'sess-p' }),
      () => {
        statusDuranteAjuste = amb.lerEstado().correcoes[0].status;
        return respostaOk(relatorioAjuste(), { custoUsd: 2, sessionId: 'sess-aj' });
      },
    ],
    limites: {
      adquirir: async (p) => { eventos.push(`adquirir:${p}`); return () => {}; },
      reservar: (usd) => { eventos.push(`reservar:${usd}`); return { ok: true, confirmar: () => {}, cancelar: () => {} }; },
      reservado: () => 0,
    },
  });
  await amb.conversador.receber(msg('faz pela EXT'));
  await amb.conversador.aguardarOcioso();

  assert.equal(statusDuranteAjuste, 'em_ajuste');
  const ajuste = amb.chamadas[1].chamada;
  assert.equal(ajuste.modo, 'ajuste');
  assert.equal(ajuste.sessionId, 'sess-p');
  assert.equal(ajuste.instrucaoAjuste, 'fazer pela EXT');
  assert.equal(ajuste.pedidoPor, 'João');
  assert.equal(ajuste.tetoUsd, 5);
  assert.deepEqual(eventos.slice(2), ['reservar:5', 'adquirir:normal']);

  const est = amb.lerEstado();
  const [antiga, nova] = est.correcoes;
  assert.equal(antiga.status, 'substituida');
  assert.equal(antiga.substituidaPor, 'CD3E');
  assert.equal(nova.codigo, 'CD3E');
  assert.equal(nova.commit, SHA_B);
  assert.deepEqual(nova.workflows, ['wf1']);
  assert.equal(nova.assinatura, 'salon:timeout');
  assert.equal(est.conversas.AB2C.codigo, 'CD3E');
  assert.equal(est.conversas.AB2C.sessionId, 'sess-aj');
  assert.ok(amb.envios.some((e) => e.texto === 'vou ajustar, leva uns minutos'));
  const relatorio = amb.envios.at(-1);
  assert.equal(relatorio.texto, 'REL CD3E pedido por João');
  assert.equal(est.mensagensRobo[`R${amb.envios.length}`].conversaId, 'AB2C');
});

test('6a2. mensagem do ajuste recebe cotação, teto do dia, gasto de hoje e uso do plano', async () => {
  const recebidos = [];
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }, { custoUsd: 0.2 }),
      respostaOk(relatorioAjuste(), { custoUsd: 1.5, plano: { cincoHoras: 0.4, semana: 0.2 } }),
    ],
    opcoes: {
      formatarMensagem: (dados) => { recebidos.push(dados); return 'REL'; },
      cotacaoDolar: async () => 5.4,
      tetoDiaUsd: 20,
    },
  });
  await amb.conversador.receber(msg('ajusta'));
  await amb.conversador.aguardarOcioso();
  assert.equal(recebidos.length, 1);
  assert.equal(recebidos[0].custoUsd, 1.5);
  assert.deepEqual(recebidos[0].custo, {
    cotacao: 5.4, tetoDiaUsd: 20, gastoHojeUsd: 1.7, plano: { cincoHoras: 0.4, semana: 0.2 },
  });
});

test('6b. ajuste sem commit novo volta a correção a pendente e avisa', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }),
      respostaOk(relatorioAjuste()),
    ],
    opcoes: { resolverCommit: async () => SHA_A },
  });
  await amb.conversador.receber(msg('ajusta'));
  await amb.conversador.aguardarOcioso();
  const est = amb.lerEstado();
  assert.equal(est.correcoes.length, 1);
  assert.equal(est.correcoes[0].status, 'pendente');
  assert.match(amb.envios.at(-1).texto, /não precisei mudar nada[\s\S]*AB2C continua valendo/);
});

test('6c. ajuste que falha volta a pendente e avisa', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }),
      { ok: false, motivo: 'tempo', detalhe: 'Investigador excedeu o tempo limite.' },
    ],
  });
  await amb.conversador.receber(msg('ajusta'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.lerEstado().correcoes[0].status, 'pendente');
  assert.match(amb.envios.at(-1).texto, /Não consegui terminar o ajuste: demorou demais[\s\S]*AB2C continua valendo/);
});

test('7. ajustar na conversa geral é tratado como nenhuma', async () => {
  const amb = criarAmbiente({
    respostas: [respostaOk({ resposta: 'ajustes nascem de um caso', acao: 'ajustar', instrucao_ajuste: 'x' })],
  });
  await amb.conversador.receber(msg('ajusta o salon', { citadaId: null, mencionaRobo: true }));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas.length, 1);
  assert.equal(amb.envios.at(-1).texto, 'ajustes nascem de um caso');
});

test('8a. mensagens durante uma pergunta são anotadas e vão juntas, em ordem', async () => {
  const primeira = adiado();
  const amb = criarAmbiente({
    respostas: [
      () => primeira.promise,
      respostaOk({ resposta: 'respondo os dois', acao: 'nenhuma' }),
    ],
  });
  await amb.conversador.receber(msg('primeira'));
  await ate(() => amb.chamadas.length === 1);
  await amb.conversador.receber(msg('segunda', { autor: { nome: 'Ian', numero: '5521900000002' } }));
  await amb.conversador.receber(msg('terceira', { autor: { nome: 'Wesley', numero: '5521900000003' } }));
  await ate(() => amb.envios.length === 3);
  assert.equal(amb.envios[1].texto, '📝 anotado, Ian. Entra quando eu terminar.');
  assert.equal(amb.envios[2].texto, '📝 anotado, Wesley. Entra quando eu terminar.');
  assert.equal(amb.chamadas.length, 1);

  primeira.resolve(respostaOk({ resposta: 'um', acao: 'nenhuma' }));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas.length, 2);
  assert.deepEqual(amb.chamadas[1].chamada.mensagens, [
    { nome: 'Ian', texto: 'segunda' },
    { nome: 'Wesley', texto: 'terceira' },
  ]);
});

test('8b. duas conversas diferentes rodam em paralelo', async () => {
  const a = adiado();
  const b = adiado();
  const amb = criarAmbiente({ respostas: [() => a.promise, () => b.promise] });
  await amb.conversador.receber(msg('no caso'));
  await amb.conversador.receber(msg('na geral', { citadaId: null, mencionaRobo: true }));
  await ate(() => amb.chamadas.length === 2);
  a.resolve(respostaOk({ resposta: 'a', acao: 'nenhuma' }));
  b.resolve(respostaOk({ resposta: 'b', acao: 'nenhuma' }));
  await amb.conversador.aguardarOcioso();
});

function respostaCancelavel(chamada, { signal }) {
  return new Promise((resolve) => {
    signal.addEventListener('abort', () => resolve({ ok: false, motivo: 'cancelado' }), { once: true });
  });
}

test('9. parar aborta a execução, volta o ajuste a pendente; sem execução responde nada rodando', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }),
      respostaCancelavel,
    ],
  });
  await amb.conversador.receber(msg('ajusta'));
  await ate(() => amb.chamadas.length === 2);
  assert.equal(amb.lerEstado().correcoes[0].status, 'em_ajuste');
  await amb.conversador.receber(msg('Parar!'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas[1].signal.aborted, true);
  assert.ok(amb.envios.some((e) => e.texto === '⏹️ parei.'));
  assert.equal(amb.lerEstado().correcoes[0].status, 'pendente');
  assert.equal(amb.envios.some((e) => /falhou/.test(e.texto)), false);
  assert.equal(amb.chamadas.length, 2);

  await amb.conversador.receber(msg('cancela'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.envios.at(-1).texto, 'Nada rodando agora.');
});

test('9b. parar mantém as mensagens já anotadas na fila', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaCancelavel,
      respostaOk({ resposta: 'respondo o Ian', acao: 'nenhuma' }),
    ],
  });
  await amb.conversador.receber(msg('primeira'));
  await ate(() => amb.chamadas.length === 1);
  await amb.conversador.receber(msg('e isso?', { autor: { nome: 'Ian', numero: '5521900000002' } }));
  await amb.conversador.receber(msg('parar'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas.length, 2);
  assert.deepEqual(amb.chamadas[1].chamada.mensagens, [{ nome: 'Ian', texto: 'e isso?' }]);
  assert.equal(amb.envios.at(-1).texto, 'respondo o Ian');
});

test('9c. parar também aborta a paralela, que não dispara ajuste depois', async () => {
  const paralela = adiado();
  let sinalParalela = null;
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }, { sessionId: 'sess-p' }),
      respostaCancelavel,
      (chamada, { signal }) => { sinalParalela = signal; return paralela.promise; },
    ],
  });
  await amb.conversador.receber(msg('ajusta'));
  await ate(() => amb.chamadas.length === 2);
  await amb.conversador.receber(msg('faz X também?', { autor: { nome: 'Wesley', numero: '5521900000003' } }));
  await ate(() => amb.chamadas.length === 3);
  await amb.conversador.receber(msg('parar'));
  await ate(() => amb.envios.some((e) => e.texto === '⏹️ parei.'));
  assert.equal(sinalParalela.aborted, true);
  // Mesmo que o claude da paralela devolva um pedido de ajuste, nada novo começa.
  paralela.resolve(respostaOk({ resposta: 'faço depois', acao: 'ajustar', instrucao_ajuste: 'X' }));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas.length, 3);
  assert.equal(amb.envios.some((e) => e.texto.startsWith('(enquanto ajusto)')), false);
  assert.equal(amb.lerEstado().correcoes[0].status, 'pendente');
});

test('6d. ajuste com commit que não toca workflow não troca a correção', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }),
      respostaOk(relatorioAjuste()),
    ],
    opcoes: { calcularWorkflowsAfetados: async () => [] },
  });
  await amb.conversador.receber(msg('ajusta'));
  await amb.conversador.aguardarOcioso();
  const est = amb.lerEstado();
  assert.equal(est.correcoes.length, 1);
  assert.equal(est.correcoes[0].status, 'pendente');
  assert.match(amb.envios.at(-1).texto, /não precisei mudar nada/);
});

test('6e. correção desatualizada durante o ajuste não gera correção nova', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }),
      () => {
        estadoMod.atualizarEstado(amb.deps.estadoArquivo, (est) => estadoMod.marcarDesatualizadas(est, ['wf0']));
        return respostaOk(relatorioAjuste());
      },
    ],
  });
  await amb.conversador.receber(msg('ajusta'));
  await amb.conversador.aguardarOcioso();
  const est = amb.lerEstado();
  assert.equal(est.correcoes.length, 1);
  assert.equal(est.correcoes[0].status, 'desatualizada');
  assert.equal(amb.envios.at(-1).texto, TEXTO_DESATUALIZADA);
});

test('11c. ajuste cancelado conta o teto reservado no custo do dia', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }, { custoUsd: 0.1 }),
      respostaCancelavel,
    ],
  });
  await amb.conversador.receber(msg('ajusta'));
  await ate(() => amb.chamadas.length === 2);
  await amb.conversador.receber(msg('parar'));
  await amb.conversador.aguardarOcioso();
  assert.equal(estadoMod.custoDoDia(amb.lerEstado(), AGORA), 5.1);
});

test('11d. ajuste cancelado conta o valor reservado com a margem dos limites', async () => {
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'x' }, { custoUsd: 0.1 }),
      respostaCancelavel,
    ],
    limites: {
      margem: 2,
      adquirir: async () => () => {},
      reservar: () => ({ ok: true, confirmar: () => {}, cancelar: () => {} }),
      reservado: () => 0,
    },
  });
  await amb.conversador.receber(msg('ajusta'));
  await ate(() => amb.chamadas.length === 2);
  await amb.conversador.receber(msg('parar'));
  await amb.conversador.aguardarOcioso();
  assert.equal(estadoMod.custoDoDia(amb.lerEstado(), AGORA), 10.1);
});

test('10. mensagem durante ajuste roda como paralela; resumo vai à próxima chamada; ajustar entra na fila', async () => {
  const ajuste = adiado();
  const amb = criarAmbiente({
    respostas: [
      respostaOk({ resposta: 'vou ajustar', acao: 'ajustar', instrucao_ajuste: 'primeiro' }, { sessionId: 'sess-p' }),
      () => ajuste.promise,
      respostaOk({ resposta: 'é o noria_core.js', acao: 'nenhuma' }, { sessionId: 'sess-fork' }),
      respostaOk({ resposta: 'anoto e faço depois', acao: 'ajustar', instrucao_ajuste: 'segundo' }, { sessionId: 'sess-fork2' }),
      respostaOk(relatorioAjuste(), { sessionId: 'sess-aj2' }),
    ],
    opcoes: { resolverCommit: async () => SHA_A },
  });
  await amb.conversador.receber(msg('ajusta'));
  await ate(() => amb.chamadas.length === 2);

  await amb.conversador.receber(msg('qual arquivo?', { autor: { nome: 'Wesley', numero: '5521900000003' } }));
  await ate(() => amb.envios.some((e) => e.texto === '(enquanto ajusto) é o noria_core.js'));
  const paralela = amb.chamadas[2].chamada;
  assert.equal(paralela.modo, 'paralela');
  assert.equal(paralela.sessionId, 'sess-p');
  assert.deepEqual(amb.lerEstado().conversas.AB2C.resumosParalelos, [
    { autor: 'Wesley', pergunta: 'qual arquivo?', resposta: 'é o noria_core.js' },
  ]);

  await amb.conversador.receber(msg('ajusta também o segundo'));
  await ate(() => amb.chamadas.length === 4);
  await ate(() => amb.envios.some((e) => e.texto === '(enquanto ajusto) anoto e faço depois'));

  ajuste.resolve(respostaOk(relatorioAjuste(), { sessionId: 'sess-aj1' }));
  await amb.conversador.aguardarOcioso();
  const segundoAjuste = amb.chamadas[4].chamada;
  assert.equal(segundoAjuste.modo, 'ajuste');
  assert.equal(segundoAjuste.instrucaoAjuste, 'segundo');
  assert.equal(segundoAjuste.sessionId, 'sess-aj1');
  assert.equal(segundoAjuste.resumosParalelos.length, 2);
  assert.deepEqual(amb.lerEstado().conversas.AB2C.resumosParalelos, []);
});

test('11a. teto do dia: avisa uma vez por dia e não chama o claude', async () => {
  const amb = criarAmbiente({
    limites: {
      adquirir: async () => () => {},
      reservar: () => ({ ok: false }),
      reservado: () => 0,
    },
  });
  await amb.conversador.receber(msg('oi'));
  await amb.conversador.aguardarOcioso();
  await amb.conversador.receber(msg('oi de novo'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas.length, 0);
  assert.equal(amb.envios.filter((e) => e.texto === TEXTO_TETO).length, 1);
});

test('11b. limite do plano gera aviso curto e não reprocessa', async () => {
  const amb = criarAmbiente({ respostas: [{ ok: false, motivo: 'limite_plano', detalhe: 'usage limit' }] });
  await amb.conversador.receber(msg('oi'));
  await amb.conversador.aguardarOcioso();
  assert.equal(amb.chamadas.length, 1);
  assert.match(amb.envios.at(-1).texto, /limite de uso do Claude/);
});

test('12. aguardarOcioso só resolve quando não há execução nem fila', async () => {
  const longa = adiado();
  const amb = criarAmbiente({ respostas: [() => longa.promise] });
  await amb.conversador.receber(msg('demora'));
  let ocioso = false;
  amb.conversador.aguardarOcioso().then(() => { ocioso = true; });
  await ate(() => amb.chamadas.length === 1);
  await new Promise((r) => setImmediate(r));
  assert.equal(ocioso, false);
  longa.resolve(respostaOk({ resposta: 'pronto', acao: 'nenhuma' }));
  await ate(() => ocioso);
});
