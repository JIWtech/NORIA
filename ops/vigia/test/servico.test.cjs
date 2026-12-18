'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const {
  PORTA_PADRAO,
  ATRASO_INICIAL_MS,
  INTERVALO_CHECAGEM_MS,
  lerPorta,
  normalizarAmbienteServico,
  criarAgendador,
  iniciarServico,
} = require('../servico.cjs');

// Relógio falso determinístico para testar timers encadeados sem esperar tempo real.
function criarRelogioFalso() {
  let agoraMs = 0;
  let proximoId = 1;
  const tarefas = new Map();

  function setTimeoutImpl(fn, atrasoMs) {
    const id = proximoId;
    proximoId += 1;
    tarefas.set(id, { id, fn, disparaEm: agoraMs + atrasoMs, atrasoMs });
    return id;
  }

  function clearTimeoutImpl(id) {
    tarefas.delete(id);
  }

  async function avancar(ms) {
    agoraMs += ms;
    while (true) {
      const prontas = Array.from(tarefas.values())
        .filter((item) => item.disparaEm <= agoraMs)
        .sort((a, b) => a.disparaEm - b.disparaEm || a.id - b.id);
      if (prontas.length === 0) break;
      const proxima = prontas[0];
      tarefas.delete(proxima.id);
      proxima.fn();
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  return {
    setTimeoutImpl,
    clearTimeoutImpl,
    avancar,
    pendentes: () => Array.from(tarefas.values()),
  };
}

function requisitarPost({ porta, caminho, corpo }) {
  return new Promise((resolve, reject) => {
    const texto = JSON.stringify(corpo);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: porta,
        path: caminho,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(texto),
          Connection: 'close',
        },
      },
      (res) => {
        const pedacos = [];
        res.on('data', (chunk) => pedacos.push(chunk));
        res.on('end', () => {
          resolve({ status: res.statusCode, corpo: Buffer.concat(pedacos).toString('utf8') });
        });
      },
    );
    req.on('error', reject);
    req.write(texto);
    req.end();
  });
}

test('constantes padrão seguem especificação (porta 8787, atraso inicial 1 min, intervalo 45 min)', () => {
  assert.equal(PORTA_PADRAO, 8787);
  assert.equal(ATRASO_INICIAL_MS, 60 * 1000);
  assert.equal(INTERVALO_CHECAGEM_MS, 45 * 60 * 1000);
});

test('lerPorta usa 8787 por padrão, aceita NORIA_VIGIA_PORTA e rejeita porta inválida', () => {
  assert.equal(lerPorta({}), 8787);
  assert.equal(lerPorta({ NORIA_VIGIA_PORTA: '9090' }), 9090);
  assert.throws(() => lerPorta({ NORIA_VIGIA_PORTA: 'abc' }), /NORIA_VIGIA_PORTA/);
  assert.throws(() => lerPorta({ NORIA_VIGIA_PORTA: '0' }), /NORIA_VIGIA_PORTA/);
  assert.throws(() => lerPorta({ NORIA_VIGIA_PORTA: '70000' }), /NORIA_VIGIA_PORTA/);
});

test('normalizarAmbienteServico propaga NORIA_VIGIA_REPO para NORIA_VIGIA_REPO_DIR sem sobrescrever', () => {
  const comRepo = normalizarAmbienteServico({ NORIA_VIGIA_REPO: '/dados/repo' });
  assert.equal(comRepo.NORIA_VIGIA_REPO, '/dados/repo');
  assert.equal(comRepo.NORIA_VIGIA_REPO_DIR, '/dados/repo');

  const comAmbos = normalizarAmbienteServico({
    NORIA_VIGIA_REPO: '/dados/repo',
    NORIA_VIGIA_REPO_DIR: '/custom/dir',
  });
  assert.equal(comAmbos.NORIA_VIGIA_REPO_DIR, '/custom/dir');
});

test('criarAgendador agenda primeira checagem após 1 min e encadeia próximas a cada 45 min', async () => {
  const relogio = criarRelogioFalso();
  let execucoes = 0;

  const agendador = criarAgendador({
    executarChecagem: async () => {
      execucoes += 1;
      return { investigados: 0, novos: 0, avisos: 0 };
    },
    setTimeoutImpl: relogio.setTimeoutImpl,
    clearTimeoutImpl: relogio.clearTimeoutImpl,
    aoLog: () => {},
    aoErro: () => {},
  });

  agendador.iniciar();
  assert.equal(execucoes, 0);
  assert.equal(relogio.pendentes().length, 1);
  assert.equal(relogio.pendentes()[0].atrasoMs, 60 * 1000);

  await relogio.avancar(59 * 1000);
  assert.equal(execucoes, 0);

  await relogio.avancar(1000);
  assert.equal(execucoes, 1);
  assert.equal(relogio.pendentes().length, 1);
  assert.equal(relogio.pendentes()[0].atrasoMs, 45 * 60 * 1000);

  await relogio.avancar(44 * 60 * 1000);
  assert.equal(execucoes, 1);

  await relogio.avancar(60 * 1000);
  assert.equal(execucoes, 2);
  assert.equal(relogio.pendentes().length, 1);
  assert.equal(relogio.pendentes()[0].atrasoMs, 45 * 60 * 1000);

  await agendador.parar();
  assert.equal(relogio.pendentes().length, 0);
});

test('criarAgendador nunca sobrepõe execuções quando a checagem demora mais que o intervalo', async () => {
  const relogio = criarRelogioFalso();
  let execucoes = 0;
  let liberarPrimeira;

  const agendador = criarAgendador({
    executarChecagem: async () => {
      execucoes += 1;
      if (execucoes === 1) {
        await new Promise((resolve) => {
          liberarPrimeira = resolve;
        });
      }
    },
    setTimeoutImpl: relogio.setTimeoutImpl,
    clearTimeoutImpl: relogio.clearTimeoutImpl,
    aoLog: () => {},
    aoErro: () => {},
  });

  agendador.iniciar();
  await relogio.avancar(60 * 1000);
  assert.equal(execucoes, 1);
  // Nenhum timer pendente enquanto a rodada atual ainda está executando.
  assert.equal(relogio.pendentes().length, 0);

  // Avança 2 horas enquanto a primeira ainda roda: não dispara segunda.
  await relogio.avancar(120 * 60 * 1000);
  assert.equal(execucoes, 1);

  liberarPrimeira();
  await new Promise((resolve) => setImmediate(resolve));

  // Somente após terminar a primeira, agenda a próxima para daqui 45 min.
  assert.equal(relogio.pendentes().length, 1);
  assert.equal(relogio.pendentes()[0].atrasoMs, 45 * 60 * 1000);

  await relogio.avancar(45 * 60 * 1000);
  assert.equal(execucoes, 2);

  await agendador.parar();
});

test('criarAgendador continua agendando após erro na checagem e reporta em aoErro', async () => {
  const relogio = criarRelogioFalso();
  const erros = [];
  let tentativas = 0;

  const agendador = criarAgendador({
    executarChecagem: async () => {
      tentativas += 1;
      if (tentativas === 1) throw new Error('falha temporária no supabase');
    },
    setTimeoutImpl: relogio.setTimeoutImpl,
    clearTimeoutImpl: relogio.clearTimeoutImpl,
    aoLog: () => {},
    aoErro: (erro) => erros.push(erro),
  });

  agendador.iniciar();
  await relogio.avancar(60 * 1000);
  assert.equal(tentativas, 1);
  assert.equal(erros.length, 1);
  assert.match(erros[0].message, /falha temporária/);

  await relogio.avancar(45 * 60 * 1000);
  assert.equal(tentativas, 2);

  await agendador.parar();
});

test('iniciarServico sobe o publicador na porta configurada, responde webhook e desliga limpo em SIGTERM', async () => {
  const relogio = criarRelogioFalso();
  const sinais = new Map();
  const recebidos = [];
  let checagens = 0;

  const servico = await iniciarServico({
    env: { NORIA_VIGIA_SILENCIO: 'desligado', NORIA_VIGIA_WEBHOOK_TOKEN: 'tok-servico-123' },
    porta: 0,
    host: '127.0.0.1',
    criarProcessadorImpl: () => async (payload) => {
      recebidos.push(payload);
    },
    executarChecagemImpl: async () => {
      checagens += 1;
    },
    setTimeoutImpl: relogio.setTimeoutImpl,
    clearTimeoutImpl: relogio.clearTimeoutImpl,
    registrarSinal: (sinal, fn) => sinais.set(sinal, fn),
    removerSinal: (sinal) => sinais.delete(sinal),
    aoLog: () => {},
    aoErro: () => {},
  });

  try {
    assert.equal(sinais.has('SIGTERM'), true);
    assert.equal(relogio.pendentes().length, 1);
    assert.equal(relogio.pendentes()[0].atrasoMs, 60 * 1000);

    const { port } = servico.servidor.address();
    const resOk = await requisitarPost({
      porta: port,
      caminho: '/webhook/tok-servico-123',
      corpo: { evento: 'teste' },
    });
    assert.equal(resOk.status, 202);

    const res404 = await requisitarPost({
      porta: port,
      caminho: '/webhook/errado',
      corpo: { evento: 'teste' },
    });
    assert.equal(res404.status, 404);

    // Simula SIGTERM recebido do Easypanel.
    const aoSigterm = sinais.get('SIGTERM');
    await aoSigterm();

    assert.equal(relogio.pendentes().length, 0);
    assert.equal(servico.servidor.listening, false);

    // Avançar relógio depois do SIGTERM não dispara checagem.
    await relogio.avancar(60 * 60 * 1000);
    assert.equal(checagens, 0);
    assert.deepEqual(recebidos, [{ evento: 'teste' }]);
  } finally {
    await servico.desligar();
  }
});

test('desligamento em SIGTERM aguarda checagem em andamento concluir sem agendar nova rodada', async () => {
  const relogio = criarRelogioFalso();
  const sinais = new Map();
  let liberarChecagem;
  let concluiuChecagem = false;
  let desligou = false;

  const servico = await iniciarServico({
    env: { NORIA_VIGIA_SILENCIO: 'desligado', NORIA_VIGIA_WEBHOOK_TOKEN: 'tok-sigterm' },
    porta: 0,
    host: '127.0.0.1',
    criarProcessadorImpl: () => async () => {},
    executarChecagemImpl: async () => {
      await new Promise((resolve) => {
        liberarChecagem = resolve;
      });
      concluiuChecagem = true;
    },
    setTimeoutImpl: relogio.setTimeoutImpl,
    clearTimeoutImpl: relogio.clearTimeoutImpl,
    registrarSinal: (sinal, fn) => sinais.set(sinal, fn),
    removerSinal: (sinal) => sinais.delete(sinal),
    aoLog: () => {},
    aoErro: () => {},
  });

  // Dispara a primeira checagem (1 min).
  await relogio.avancar(60 * 1000);
  assert.equal(concluiuChecagem, false);

  // Envia SIGTERM enquanto a checagem está em andamento.
  const promessaDesligar = sinais.get('SIGTERM')().then(() => {
    desligou = true;
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(desligou, false);

  liberarChecagem();
  await promessaDesligar;

  assert.equal(concluiuChecagem, true);
  assert.equal(desligou, true);
  assert.equal(relogio.pendentes().length, 0);
  assert.equal(servico.servidor.listening, false);
});

test('desligamento espera a publicação já aceita terminar (comando roda depois do 202)', async () => {
  const relogio = criarRelogioFalso();
  const sinais = new Map();
  let liberarPublicacao;
  let publicacaoTerminou = false;
  let desligou = false;

  const servico = await iniciarServico({
    env: { NORIA_VIGIA_SILENCIO: 'desligado', NORIA_VIGIA_WEBHOOK_TOKEN: 'tok-fila' },
    porta: 0,
    host: '127.0.0.1',
    criarProcessadorImpl: () => async () => {
      await new Promise((resolve) => { liberarPublicacao = resolve; });
      publicacaoTerminou = true;
    },
    executarChecagemImpl: async () => {},
    setTimeoutImpl: relogio.setTimeoutImpl,
    clearTimeoutImpl: relogio.clearTimeoutImpl,
    registrarSinal: (sinal, fn) => sinais.set(sinal, fn),
    removerSinal: (sinal) => sinais.delete(sinal),
    aoLog: () => {},
    aoErro: () => {},
  });

  const { port } = servico.servidor.address();
  const res = await requisitarPost({ porta: port, caminho: '/webhook/tok-fila', corpo: { evento: 'publicar' } });
  assert.equal(res.status, 202);

  const promessaDesligar = sinais.get('SIGTERM')().then(() => { desligou = true; });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(desligou, false, 'não pode encerrar com publicação em andamento');

  liberarPublicacao();
  await promessaDesligar;
  assert.equal(publicacaoTerminou, true);
  assert.equal(desligou, true);
});

test('ao subir, o serviço roda a recuperação de publicações interrompidas antes de aceitar comandos', async () => {
  const ordem = [];
  const servico = await iniciarServico({
    env: { NORIA_VIGIA_SILENCIO: 'desligado', NORIA_VIGIA_WEBHOOK_TOKEN: 'tok-rec' },
    porta: 0,
    host: '127.0.0.1',
    criarProcessadorImpl: () => ({
      token: 'tok-rec',
      aoComando: async () => {},
      recuperar: async () => { ordem.push('recuperar'); return ['F7K2']; },
    }),
    criarServidorImpl: (opcoes) => { ordem.push('servidor'); return require('../publicador.cjs').criarServidor(opcoes); },
    executarChecagemImpl: async () => {},
    setTimeoutImpl: () => 1,
    clearTimeoutImpl: () => {},
    registrarSinal: () => {},
    removerSinal: () => {},
    aoLog: (msg) => ordem.push(msg),
    aoErro: () => {},
  });
  try {
    assert.equal(ordem[0], 'recuperar');
    assert.match(ordem[1], /F7K2/);
    assert.equal(ordem[2], 'servidor');
  } finally {
    await servico.desligar();
  }
});

test('serviço libera ajustes interrompidos ao subir e avisa', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const estadoMod = require('../lib/estado.cjs');
  const { recuperarAjustesInterrompidos } = require('../publicador.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-ajuste-'));
  const estadoArquivo = path.join(dir, 'estado.json');
  const agora = new Date('2026-12-11T15:00:00.000Z');
  estadoMod.atualizarEstado(estadoArquivo, (est) => {
    estadoMod.criarCorrecao(est, {
      assinatura: 's', tenant: 'salon', branch: 'vigia/x', base: 'f'.repeat(40), commit: 'a'.repeat(40),
      workflows: [], agora, gerarCodigo: () => 'AB2C',
    });
    estadoMod.iniciarAjuste(est, { codigo: 'AB2C', agora });
  });
  const enviadas = [];
  try {
    const liberadas = await recuperarAjustesInterrompidos({
      estadoArquivo,
      grupoJid: 'grupo@g.us',
      whatsapp: { enviarTexto: async (g, t) => { enviadas.push(t); return { id: null }; } },
    });
    assert.deepEqual(liberadas, ['AB2C']);
    assert.equal(estadoMod.carregarEstado(estadoArquivo).correcoes[0].status, 'pendente');
    assert.equal(enviadas.length, 1);
    assert.match(enviadas[0], /AB2C/);

    const segunda = await recuperarAjustesInterrompidos({
      estadoArquivo,
      grupoJid: 'grupo@g.us',
      whatsapp: { enviarTexto: async (g, t) => { enviadas.push(t); return { id: null }; } },
    });
    assert.deepEqual(segunda, []);
    assert.equal(enviadas.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Sobe o serviço com a montagem real (só o envio ao WhatsApp é falso) sobre o estado deixado por uma queda.
async function subirDepoisDeQueda(t, {
  prepararPasta = () => {}, executarChecagemImpl = async () => null, envExtra = {}, consultarGrupo = () => [],
} = {}) {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const estadoMod = require('../lib/estado.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vigia-queda-'));
  const enviadas = [];
  const erros = [];
  const fetchOriginal = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/group/participants/')) {
      return { ok: true, status: 200, json: async () => ({ participants: consultarGrupo() }) };
    }
    enviadas.push(JSON.parse(init.body).text);
    const corpo = { key: { id: `R${enviadas.length}` } };
    return { ok: true, status: 200, json: async () => corpo, text: async () => JSON.stringify(corpo) };
  };
  const agora = new Date();
  estadoMod.atualizarEstado(path.join(dir, 'estado.json'), (est) => {
    estadoMod.criarCorrecao(est, {
      assinatura: 's', tenant: 'salon', branch: 'vigia/x', base: 'f'.repeat(40), commit: 'a'.repeat(40),
      workflows: ['wf'], agora, gerarCodigo: () => 'AB2C',
    });
    estadoMod.decidirCorrecao(est, { codigo: 'AB2C', acao: 'publicar', agora });
    est.mensagensEmAberto = { M1: { texto: 'por que deu erro?', em: agora.toISOString() } };
  });
  prepararPasta({ dir, fs, path });

  const relogio = criarRelogioFalso();
  const servico = await iniciarServico({
    env: {
      NORIA_VIGIA_HOME: dir,
      NORIA_VIGIA_SILENCIO: 'desligado',
      NORIA_VIGIA_WEBHOOK_TOKEN: 'tok-queda',
      NORIA_VIGIA_GRUPO_JID: 'grupo@g.us',
      NORIA_VIGIA_AUTORIZADOS: 'Ana:5511900000001',
      SUPABASE_URL: 'http://127.0.0.1:1',
      SUPABASE_SERVICE_ROLE_KEY: 'chave-de-teste-supabase',
      N8N_BASE_URL: 'http://127.0.0.1:1',
      N8N_API_KEY: 'chave-de-teste-n8n',
      EVOLUTION_BASE_URL: 'http://127.0.0.1:1',
      EVOLUTION_API_KEY: 'chave-de-teste-evolution',
      EVOLUTION_INSTANCE: 'teste',
      ...envExtra,
    },
    porta: 0,
    host: '127.0.0.1',
    executarChecagemImpl,
    setTimeoutImpl: relogio.setTimeoutImpl,
    clearTimeoutImpl: relogio.clearTimeoutImpl,
    registrarSinal: () => {},
    removerSinal: () => {},
    aoLog: () => {},
    aoErro: (msg) => erros.push(msg),
  });
  t.after(async () => {
    await servico.desligar();
    globalThis.fetch = fetchOriginal;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { enviadas, erros, relogio };
}

test('depois de uma queda, avisa da publicação e da pergunta pendente mesmo se uma trava não sair', async (t) => {
  const { enviadas, erros } = await subirDepoisDeQueda(t, {
    // Uma pasta no lugar da trava do git não pode ser apagada como arquivo.
    prepararPasta: ({ dir, fs, path }) => {
      const trava = path.join(dir, 'git.trava');
      fs.mkdirSync(trava);
      const ontem = new Date(Date.now() - 24 * 60 * 60 * 1000);
      fs.utimesSync(trava, ontem, ontem);
    },
  });
  assert.equal(enviadas.length, 2);
  assert.match(enviadas[0], /no meio de uma publicação[\s\S]*AB2C/);
  assert.match(enviadas[1], /Pode mandar de novo\?/);
  assert.equal(erros.length, 1);
});

test('descobre o ID do robô no grupo ao subir e, se não der, tenta de novo a cada rodada', async (t) => {
  let consultas = 0;
  let rodadas = 0;
  const { relogio } = await subirDepoisDeQueda(t, {
    envExtra: { NORIA_VIGIA_ROBO_IDS: '5511900000009@s.whatsapp.net' },
    consultarGrupo: () => {
      consultas += 1;
      if (consultas === 1) throw new Error('fora do ar');
      return [{ id: '123456789012345@lid', phoneNumber: '5511900000009@s.whatsapp.net' }];
    },
    executarChecagemImpl: async () => { rodadas += 1; return null; },
  });
  const esperar = () => new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(consultas, 1);
  await relogio.avancar(ATRASO_INICIAL_MS);
  await esperar();
  assert.deepEqual([consultas, rodadas], [2, 1]);
  await relogio.avancar(INTERVALO_CHECAGEM_MS);
  await esperar();
  assert.deepEqual([consultas, rodadas], [2, 2]);
});

test('três rodadas sem conseguir olhar os erros viram um aviso só no grupo', async (t) => {
  const { enviadas, relogio } = await subirDepoisDeQueda(t, {
    executarChecagemImpl: async () => { throw new Error('ECONNREFUSED 127.0.0.1:1'); },
  });
  enviadas.length = 0;
  await relogio.avancar(ATRASO_INICIAL_MS);
  await relogio.avancar(INTERVALO_CHECAGEM_MS);
  assert.equal(enviadas.length, 0);
  await relogio.avancar(INTERVALO_CHECAGEM_MS);
  await relogio.avancar(INTERVALO_CHECAGEM_MS);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(enviadas.length, 1);
  assert.match(enviadas[0], /Faz mais de uma hora que não consigo olhar os erros/);
  assert.doesNotMatch(enviadas[0], /ECONNREFUSED/);
});

test('desligar espera o conversador ficar ocioso', async () => {
  let liberarConversa;
  let desligou = false;
  const servico = await iniciarServico({
    env: { NORIA_VIGIA_SILENCIO: 'desligado', NORIA_VIGIA_WEBHOOK_TOKEN: 'tok-conv' },
    porta: 0,
    host: '127.0.0.1',
    criarProcessadorImpl: () => ({
      token: 'tok-conv',
      aoComando: async () => {},
      conversador: {
        aguardarOcioso: () => new Promise((resolve) => { liberarConversa = resolve; }),
      },
    }),
    executarChecagemImpl: async () => {},
    setTimeoutImpl: () => 1,
    clearTimeoutImpl: () => {},
    registrarSinal: () => {},
    removerSinal: () => {},
    aoLog: () => {},
    aoErro: () => {},
  });
  const promessa = servico.desligar().then(() => { desligou = true; });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(desligou, false, 'não pode encerrar com conversa em andamento');
  liberarConversa();
  await promessa;
  assert.equal(desligou, true);
});

test('checagem e conversador recebem a mesma instância de limites', async () => {
  const relogio = criarRelogioFalso();
  let limitesProcessador = null;
  let limitesChecagem = null;
  const servico = await iniciarServico({
    env: { NORIA_VIGIA_SILENCIO: 'desligado', NORIA_VIGIA_WEBHOOK_TOKEN: 'tok-lim', NORIA_VIGIA_MAX_CLAUDE: '2' },
    porta: 0,
    host: '127.0.0.1',
    criarProcessadorImpl: (env, { limites }) => {
      limitesProcessador = limites;
      return { token: 'tok-lim', aoComando: async () => {} };
    },
    executarCliImpl: async (env, opcoes) => {
      limitesChecagem = opcoes.limites;
      return null;
    },
    setTimeoutImpl: relogio.setTimeoutImpl,
    clearTimeoutImpl: relogio.clearTimeoutImpl,
    registrarSinal: () => {},
    removerSinal: () => {},
    aoLog: () => {},
    aoErro: () => {},
  });
  try {
    await relogio.avancar(ATRASO_INICIAL_MS);
    assert.ok(limitesProcessador && typeof limitesProcessador.adquirir === 'function');
    assert.equal(limitesChecagem, limitesProcessador);
    // O teto por chamada do claude não é rígido: o serviço reserva o dobro.
    assert.equal(limitesProcessador.margem, 2);
  } finally {
    await servico.desligar();
  }
});
