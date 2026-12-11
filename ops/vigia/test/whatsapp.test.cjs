'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { criarClienteEvolution, lerComando } = require('../lib/whatsapp.cjs');

const GRUPO_JID = '120363000000000001@g.us';
const OUTRO_GRUPO_JID = '120363000000000099@g.us';

function montarPayload({
  event = 'messages.upsert',
  remoteJid = GRUPO_JID,
  participant = '5521999990001@s.whatsapp.net',
  participantAlt,
  participantPn,
  fromMe = false,
  message = { conversation: 'publicar F7K2' },
} = {}) {
  const key = {
    remoteJid,
    fromMe,
    id: 'MSG001',
    participant,
  };
  if (participantAlt !== undefined) key.participantAlt = participantAlt;
  if (participantPn !== undefined) key.participantPn = participantPn;

  return {
    event,
    instance: 'vigia-bot',
    data: { key, message },
  };
}

test('lerComando aceita comando valido de numero autorizado', () => {
  const payload = montarPayload({
    participant: '5521999990001@s.whatsapp.net',
    message: { conversation: 'publicar F7K2' },
  });

  const resultado = lerComando(payload, {
    grupoJid: GRUPO_JID,
    autorizados: ['+55 21 99999-0001'],
  });

  assert.deepEqual(resultado, {
    codigo: 'F7K2',
    acao: 'publicar',
    autor: '5521999990001',
  });
});

test('lerComando aceita comando recusar em extendedTextMessage', () => {
  const payload = montarPayload({
    participant: '5521999990002@s.whatsapp.net',
    message: { extendedTextMessage: { text: 'recusar K9M3' } },
  });

  const resultado = lerComando(payload, {
    grupoJid: GRUPO_JID,
    autorizados: ['5521999990002@s.whatsapp.net'],
  });

  assert.deepEqual(resultado, {
    codigo: 'K9M3',
    acao: 'recusar',
    autor: '5521999990002',
  });
});

test('lerComando ignora mesmo texto de numero nao autorizado', () => {
  const payload = montarPayload({
    participant: '5521888887777@s.whatsapp.net',
    message: { conversation: 'publicar F7K2' },
  });

  const resultado = lerComando(payload, {
    grupoJid: GRUPO_JID,
    autorizados: ['5521999990001'],
  });

  assert.equal(resultado, null);
});

test('lerComando ignora mensagem de outro grupo', () => {
  const payload = montarPayload({
    remoteJid: OUTRO_GRUPO_JID,
    participant: '5521999990001@s.whatsapp.net',
    message: { conversation: 'publicar F7K2' },
  });

  const resultado = lerComando(payload, {
    grupoJid: GRUPO_JID,
    autorizados: ['5521999990001'],
  });

  assert.equal(resultado, null);
});

test('lerComando aceita autor como LID presente na lista de autorizados', () => {
  const payload = montarPayload({
    participant: '198765432109876@lid',
    message: { conversation: 'publicar F7K2' },
  });

  const resultado = lerComando(payload, {
    grupoJid: GRUPO_JID,
    autorizados: ['198765432109876@lid'],
  });

  assert.deepEqual(resultado, {
    codigo: 'F7K2',
    acao: 'publicar',
    autor: '198765432109876',
  });
});

test('lerComando ignora autor como LID ausente da lista e sem numero alternativo', () => {
  const payload = montarPayload({
    participant: '198765432109876@lid',
    message: { conversation: 'publicar F7K2' },
  });

  const resultado = lerComando(payload, {
    grupoJid: GRUPO_JID,
    autorizados: ['5521999990001'],
  });

  assert.equal(resultado, null);
});

test('lerComando aceita autor como LID quando participantAlt ou participantPn esta autorizado', () => {
  const payloadAlt = montarPayload({
    participant: '198765432109876@lid',
    participantAlt: '5521999990001@s.whatsapp.net',
    message: { conversation: 'publicar F7K2' },
  });

  const resAlt = lerComando(payloadAlt, {
    grupoJid: GRUPO_JID,
    autorizados: ['+55 (21) 99999-0001'],
  });

  assert.deepEqual(resAlt, {
    codigo: 'F7K2',
    acao: 'publicar',
    autor: '5521999990001',
  });

  const payloadPn = montarPayload({
    participant: '198765432109876@lid',
    participantPn: '5521999990002@s.whatsapp.net',
    message: { conversation: 'recusar B4D8' },
  });

  const resPn = lerComando(payloadPn, {
    grupoJid: GRUPO_JID,
    autorizados: ['5521999990002'],
  });

  assert.deepEqual(resPn, {
    codigo: 'B4D8',
    acao: 'recusar',
    autor: '5521999990002',
  });
});

test('lerComando ignora mensagens fromMe', () => {
  const payload = montarPayload({
    fromMe: true,
    participant: '5521999990001@s.whatsapp.net',
    message: { conversation: 'publicar F7K2' },
  });

  const resultado = lerComando(payload, {
    grupoJid: GRUPO_JID,
    autorizados: ['5521999990001'],
  });

  assert.equal(resultado, null);
});

test('lerComando normaliza maiusculas e espacos em Publicar f7k2 ', () => {
  const payload = montarPayload({
    participant: '5521999990001@s.whatsapp.net',
    message: { conversation: 'Publicar f7k2 ' },
  });

  const resultado = lerComando(payload, {
    grupoJid: GRUPO_JID,
    autorizados: ['5521999990001'],
  });

  assert.deepEqual(resultado, {
    codigo: 'F7K2',
    acao: 'publicar',
    autor: '5521999990001',
  });
});

test('lerComando ignora evento diferente de messages.upsert e texto fora do formato', () => {
  const outroEvento = montarPayload({
    event: 'messages.update',
    message: { conversation: 'publicar F7K2' },
  });
  assert.equal(
    lerComando(outroEvento, { grupoJid: GRUPO_JID, autorizados: ['5521999990001'] }),
    null
  );

  const textoComum = montarPayload({
    message: { conversation: 'oi pessoal, tudo bem?' },
  });
  assert.equal(
    lerComando(textoComum, { grupoJid: GRUPO_JID, autorizados: ['5521999990001'] }),
    null
  );

  const codigoInvalido = montarPayload({
    message: { conversation: 'publicar 01AB' },
  });
  assert.equal(
    lerComando(codigoInvalido, { grupoJid: GRUPO_JID, autorizados: ['5521999990001'] }),
    null
  );
});

test('criarClienteEvolution envia texto via POST /message/sendText/<instancia>', async () => {
  const chamadas = [];
  const fetchDuble = async (url, init) => {
    chamadas.push({ url, init });
    return { ok: true, status: 201 };
  };

  const cliente = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local/',
    chave: 'segredo-evo-teste',
    instancia: 'vigia-bot',
    fetchImpl: fetchDuble,
  });

  await cliente.enviarTexto(GRUPO_JID, 'Relatorio de teste');

  assert.equal(chamadas.length, 1);
  assert.equal(chamadas[0].url, 'https://evo.exemplo.local/message/sendText/vigia-bot');
  assert.equal(chamadas[0].init.method, 'POST');
  assert.equal(chamadas[0].init.headers['Content-Type'], 'application/json');
  assert.equal(chamadas[0].init.headers.apikey, 'segredo-evo-teste');
  assert.deepEqual(JSON.parse(chamadas[0].init.body), {
    number: GRUPO_JID,
    text: 'Relatorio de teste',
  });
});

test('criarClienteEvolution lanca erro claro sem expor chave em falha HTTP ou de rede', async () => {
  const segredo = 'segredo-super-confidencial-123';

  const clienteHttp = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local',
    chave: segredo,
    instancia: 'vigia-bot',
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      text: async () => `unauthorized ${segredo}`,
    }),
  });

  await assert.rejects(
    () => clienteHttp.enviarTexto(GRUPO_JID, 'Teste'),
    (erro) => {
      assert.ok(erro instanceof Error);
      assert.match(erro.message, /401/);
      assert.equal(erro.message.includes(segredo), false);
      return true;
    }
  );

  const clienteRede = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local',
    chave: segredo,
    instancia: 'vigia-bot',
    fetchImpl: async () => {
      throw new Error(`falha de rede com ${segredo}`);
    },
  });

  await assert.rejects(
    () => clienteRede.enviarTexto(GRUPO_JID, 'Teste'),
    (erro) => {
      assert.ok(erro instanceof Error);
      assert.equal(erro.message.includes(segredo), false);
      return true;
    }
  );
});

test('lerComando aceita evento MESSAGES_UPSERT', () => {
  const payload = montarPayload({
    event: 'MESSAGES_UPSERT',
    participant: '5521999990001@s.whatsapp.net',
    message: { conversation: 'publicar F7K2' },
  });

  const resultado = lerComando(payload, {
    grupoJid: GRUPO_JID,
    autorizados: ['5521999990001'],
  });

  assert.deepEqual(resultado, {
    codigo: 'F7K2',
    acao: 'publicar',
    autor: '5521999990001',
  });
});

test('lerComando desembrulha ephemeralMessage com conversation e extendedTextMessage', () => {
  const payloadConv = montarPayload({
    participant: '5521999990001@s.whatsapp.net',
    message: {
      ephemeralMessage: {
        message: { conversation: 'publicar F7K2' },
      },
    },
  });

  assert.deepEqual(
    lerComando(payloadConv, {
      grupoJid: GRUPO_JID,
      autorizados: ['5521999990001'],
    }),
    {
      codigo: 'F7K2',
      acao: 'publicar',
      autor: '5521999990001',
    }
  );

  const payloadExt = montarPayload({
    event: 'MESSAGES_UPSERT',
    participant: '5521999990002@s.whatsapp.net',
    message: {
      ephemeralMessage: {
        message: { extendedTextMessage: { text: 'recusar K9M3' } },
      },
    },
  });

  assert.deepEqual(
    lerComando(payloadExt, {
      grupoJid: GRUPO_JID,
      autorizados: ['5521999990002'],
    }),
    {
      codigo: 'K9M3',
      acao: 'recusar',
      autor: '5521999990002',
    }
  );

  const payloadInvalido = montarPayload({
    message: { ephemeralMessage: { message: null } },
  });

  assert.equal(
    lerComando(payloadInvalido, {
      grupoJid: GRUPO_JID,
      autorizados: ['5521999990001'],
    }),
    null
  );
});

test('criarClienteEvolution usa timeout padrao de 30000 ms e limpa temporizador apos envio', async () => {
  const agendamentos = [];
  const limpezas = [];
  let sinalRecebido = null;

  const cliente = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local',
    chave: 'segredo-evo-teste',
    instancia: 'vigia-bot',
    fetchImpl: async (_url, init) => {
      sinalRecebido = init.signal;
      return { ok: true, status: 201 };
    },
    setTimeoutImpl: (fn, ms) => {
      const handle = { id: 1, fn, ms };
      agendamentos.push(ms);
      return handle;
    },
    clearTimeoutImpl: (handle) => {
      limpezas.push(handle);
    },
  });

  await cliente.enviarTexto(GRUPO_JID, 'Teste de timeout padrao');

  assert.deepEqual(agendamentos, [30000]);
  assert.equal(limpezas.length, 1);
  assert.ok(sinalRecebido instanceof AbortSignal);
  assert.equal(sinalRecebido.aborted, false);
});

test('criarClienteEvolution aborta envio e lanca erro claro ao estourar timeoutMs', async () => {
  const segredo = 'segredo-timeout-999';
  let abortou = false;
  let sinalRecebido = null;

  const cliente = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local',
    chave: segredo,
    instancia: 'vigia-bot',
    timeoutMs: 20,
    fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
      sinalRecebido = init.signal;
      init.signal.addEventListener('abort', () => {
        abortou = true;
        reject(new Error(`AbortError com ${segredo}`));
      });
    }),
  });

  await assert.rejects(
    () => cliente.enviarTexto(GRUPO_JID, 'Teste timeout'),
    (erro) => {
      assert.ok(erro instanceof Error);
      assert.match(erro.message, /tempo limite/i);
      assert.match(erro.message, /20\s*ms/i);
      assert.equal(erro.message.includes(segredo), false);
      return true;
    }
  );

  assert.equal(abortou, true);
  assert.equal(sinalRecebido.aborted, true);
});

test('criarClienteEvolution encerra por timeoutMs mesmo quando fetchImpl ignora signal', async () => {
  const cliente = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local',
    chave: 'segredo-evo-teste',
    instancia: 'vigia-bot',
    timeoutMs: 20,
    fetchImpl: () => new Promise(() => {}),
  });

  await assert.rejects(
    () => cliente.enviarTexto(GRUPO_JID, 'Teste pendente'),
    (erro) => {
      assert.ok(erro instanceof Error);
      assert.match(erro.message, /tempo limite/i);
      assert.match(erro.message, /20\s*ms/i);
      return true;
    }
  );
});

test('criarClienteEvolution rejeita timeoutMs invalido', () => {
  for (const timeoutMs of [0, -10, Number.NaN, '30000']) {
    assert.throws(
      () => criarClienteEvolution({
        baseUrl: 'https://evo.exemplo.local',
        chave: 'segredo-evo-teste',
        instancia: 'vigia-bot',
        fetchImpl: async () => ({ ok: true, status: 200 }),
        timeoutMs,
      }),
      /timeoutMs/i
    );
  }
});

test('criarClienteEvolution oculta segredos inline, Bearer e credenciais de URL em erro de rede', async () => {
  const segredoChave = 'segredo-evo-r1e';
  const segredoBearer = 'token_vazado_999';
  const segredoInline = 'chave_inline_777';
  const segredoUrl = 'senha_url_555';
  const segredoProp = 'segredo_prop_444';

  const cliente = criarClienteEvolution({
    baseUrl: 'https://evo.exemplo.local',
    chave: segredoChave,
    instancia: 'vigia-bot',
    fetchImpl: async () => {
      const erro = new Error(
        `falha ${segredoChave} Bearer ${segredoBearer} EVOLUTION_API_KEY=${segredoInline} ` +
        `https://admin:${segredoUrl}@evo.exemplo.local extra ${segredoProp}`
      );
      erro.token = segredoProp;
      throw erro;
    },
  });

  await assert.rejects(
    () => cliente.enviarTexto(GRUPO_JID, 'Teste sanitizacao'),
    (erro) => {
      assert.ok(erro instanceof Error);
      for (const vazamento of [segredoChave, segredoBearer, segredoInline, segredoUrl, segredoProp]) {
        assert.equal(erro.message.includes(vazamento), false);
      }
      assert.match(erro.message, /\[OCULTO\]/);
      return true;
    }
  );
});
