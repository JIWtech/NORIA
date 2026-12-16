'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { criarServidor, criarProcessadorComandos } = require('../publicador.cjs');
const { lerComando } = require('../lib/whatsapp.cjs');

function fazerRequisicao({ porta, metodo = 'POST', caminho, corpo }) {
  return new Promise((resolve, reject) => {
    const payloadTexto = typeof corpo === 'string' ? corpo : corpo === undefined ? '' : JSON.stringify(corpo);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: porta,
        path: caminho,
        method: metodo,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payloadTexto),
          Connection: 'close',
        },
      },
      (res) => {
        const pedacos = [];
        res.on('data', (chunk) => pedacos.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            corpo: Buffer.concat(pedacos).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (payloadTexto) req.write(payloadTexto);
    req.end();
  });
}

async function comServidor(opcoes, fn) {
  const servidor = criarServidor(opcoes);
  await new Promise((resolve) => servidor.listen(0, '127.0.0.1', resolve));
  const { port } = servidor.address();
  try {
    await fn(port, servidor);
  } finally {
    servidor.closeAllConnections?.();
    await new Promise((resolve) => servidor.close(resolve));
  }
}

function criarPayloadGrupo({
  grupoJid = '120363000000000000@g.us',
  participante = '5511999999999@s.whatsapp.net',
  texto = 'publicar F7K2',
  fromMe = false,
} = {}) {
  return {
    event: 'messages.upsert',
    data: {
      key: {
        remoteJid: grupoJid,
        participant: participante,
        fromMe,
      },
      message: {
        conversation: texto,
      },
    },
  };
}

// Dublê em memória seguindo exatamente as interfaces de estado.cjs da Tarefa 2 + R1-A + Tarefa 8.
function criarDubleEstado(correcoesIniciais = []) {
  const estado = {
    pontoControle: null,
    assinaturas: {},
    correcoes: structuredClone(correcoesIniciais),
  };
  const chamadas = [];

  function atualizarEstado(arquivo, fn) {
    chamadas.push({ tipo: 'atualizarEstado', arquivo });
    return fn(estado);
  }

  function decidirCorrecao(est, { codigo, acao, agora }) {
    chamadas.push({ tipo: 'decidirCorrecao', codigo, acao });
    const alvo = est.correcoes.find((c) => c.codigo === codigo);
    if (!alvo) return { ok: false, motivo: 'inexistente' };
    if (alvo.status === 'desatualizada') return { ok: false, motivo: 'desatualizado' };
    if (alvo.status !== 'pendente') return { ok: false, motivo: 'usado' };

    const idadeMs = agora.getTime() - new Date(alvo.criadaEm).getTime();
    if (idadeMs > 24 * 60 * 60 * 1000) {
      alvo.status = 'vencida';
      return { ok: false, motivo: 'vencido' };
    }

    if (acao === 'publicar') {
      const temAprovada = est.correcoes.some((c) => c.status === 'aprovada');
      if (temAprovada) return { ok: false, motivo: 'fora_de_ordem' };
      const maisAntiga = est.correcoes.find((c) => c.status === 'pendente');
      if (maisAntiga && maisAntiga.codigo !== alvo.codigo) {
        return { ok: false, motivo: 'fora_de_ordem' };
      }
      alvo.status = 'aprovada';
      return { ok: true, correcao: structuredClone(alvo) };
    }

    alvo.status = 'recusada';
    return { ok: true, correcao: structuredClone(alvo) };
  }

  function concluirPublicacao(est, { codigo, ok, etapa }) {
    chamadas.push({ tipo: 'concluirPublicacao', codigo, ok, etapa });
    const alvo = est.correcoes.find((c) => c.codigo === codigo);
    if (!alvo) return;
    alvo.status = ok ? 'publicada' : 'falhou';
    alvo.etapa = etapa ?? null;
  }

  function marcarDesatualizadas(est, workflowsPublicados) {
    chamadas.push({ tipo: 'marcarDesatualizadas', workflowsPublicados: [...workflowsPublicados] });
    const conjunto = new Set(workflowsPublicados);
    const afetadas = [];
    for (const c of est.correcoes) {
      if (c.status === 'pendente' && c.workflows.some((wf) => conjunto.has(wf))) {
        c.status = 'desatualizada';
        afetadas.push(structuredClone(c));
      }
    }
    return afetadas;
  }

  return {
    estado,
    chamadas,
    atualizarEstado,
    decidirCorrecao,
    concluirPublicacao,
    marcarDesatualizadas,
  };
}

function criarDubleFormatarAviso() {
  const avisos = [];
  function formatarAviso(tipo, dados) {
    avisos.push({ tipo, dados: structuredClone(dados) });
    return `[${tipo}] ${JSON.stringify(dados)}`;
  }
  return { avisos, formatarAviso };
}

test('criarServidor retorna 404 quando token está errado', async () => {
  let chamado = false;
  await comServidor(
    {
      token: 'segredo-webhook-123',
      aoComando: async () => {
        chamado = true;
      },
    },
    async (porta) => {
      const resErrado = await fazerRequisicao({
        porta,
        caminho: '/webhook/token-errado',
        corpo: { ok: true },
      });
      assert.equal(resErrado.status, 404);

      const resRota = await fazerRequisicao({
        porta,
        caminho: '/outra-rota',
        corpo: { ok: true },
      });
      assert.equal(resRota.status, 404);
    }
  );
  assert.equal(chamado, false);
});

test('criarServidor retorna 400 quando corpo JSON é inválido', async () => {
  let chamado = false;
  await comServidor(
    {
      token: 'tok-valido',
      aoComando: async () => {
        chamado = true;
      },
    },
    async (porta) => {
      const resInvalido = await fazerRequisicao({
        porta,
        caminho: '/webhook/tok-valido',
        corpo: '{json-quebrado',
      });
      assert.equal(resInvalido.status, 400);

      const resArray = await fazerRequisicao({
        porta,
        caminho: '/webhook/tok-valido',
        corpo: '[1, 2, 3]',
      });
      assert.equal(resArray.status, 400);
    }
  );
  assert.equal(chamado, false);
});

test('criarServidor responde rápido e processa dois comandos simultâneos em sequência', async () => {
  const ordem = [];
  let liberarPrimeiro;
  const promessaPrimeiro = new Promise((resolve) => {
    liberarPrimeiro = resolve;
  });
  let concluiuSegundo;
  const promessaFim = new Promise((resolve) => {
    concluiuSegundo = resolve;
  });

  await comServidor(
    {
      token: 'tok-fila',
      aoComando: async (payload) => {
        ordem.push(`inicio:${payload.id}`);
        if (payload.id === 1) {
          await promessaPrimeiro;
        }
        ordem.push(`fim:${payload.id}`);
        if (payload.id === 2) concluiuSegundo();
      },
    },
    async (porta) => {
      const [res1, res2] = await Promise.all([
        fazerRequisicao({ porta, caminho: '/webhook/tok-fila', corpo: { id: 1 } }),
        fazerRequisicao({ porta, caminho: '/webhook/tok-fila', corpo: { id: 2 } }),
      ]);

      // Responde rápido (202) antes mesmo de o primeiro comando terminar.
      assert.equal(res1.status, 202);
      assert.equal(res2.status, 202);

      // Aguarda microtask para confirmar que o segundo não começou antes do fim do primeiro.
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(ordem, ['inicio:1']);

      liberarPrimeiro();
      await promessaFim;
      assert.deepEqual(ordem, ['inicio:1', 'fim:1', 'inicio:2', 'fim:2']);
    }
  );
});

test('criarServidor não deixa conversa esperando atrás de uma publicação na fila', async () => {
  const ordem = [];
  let liberarPublicacao;
  const publicacao = new Promise((resolve) => { liberarPublicacao = resolve; });
  const aoComando = async (payload) => {
    ordem.push(`inicio:${payload.id}`);
    if (payload.id === 'publicar') await publicacao;
    ordem.push(`fim:${payload.id}`);
  };
  aoComando.ehImediato = (payload) => payload.id === 'parar';
  let servidorRef;
  await comServidor({ token: 'tok-rapido', aoComando }, async (porta, servidor) => {
    servidorRef = servidor;
    await fazerRequisicao({ porta, caminho: '/webhook/tok-rapido', corpo: { id: 'publicar' } });
    await fazerRequisicao({ porta, caminho: '/webhook/tok-rapido', corpo: { id: 'parar' } });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(ordem, ['inicio:publicar', 'inicio:parar', 'fim:parar']);
    let drenou = false;
    const espera = servidorRef.aguardarFila().then(() => { drenou = true; });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(drenou, false);
    liberarPublicacao();
    await espera;
    assert.deepEqual(ordem, ['inicio:publicar', 'inicio:parar', 'fim:parar', 'fim:publicar']);
  });
});

test('criarServidor continua processando a fila mesmo quando um comando falha', async () => {
  const erros = [];
  let fimSegundo;
  const promessaSegundo = new Promise((resolve) => {
    fimSegundo = resolve;
  });

  await comServidor(
    {
      token: 'tok-erro',
      aoErro: (err) => erros.push(err.message),
      aoComando: async (payload) => {
        if (payload.id === 1) throw new Error('falha no primeiro');
        fimSegundo(payload.id);
      },
    },
    async (porta) => {
      await fazerRequisicao({ porta, caminho: '/webhook/tok-erro', corpo: { id: 1 } });
      await fazerRequisicao({ porta, caminho: '/webhook/tok-erro', corpo: { id: 2 } });
      const idFinal = await promessaSegundo;
      assert.equal(idFinal, 2);
      assert.deepEqual(erros, ['falha no primeiro']);
    }
  );
});

test('processador ignora mensagem de não autorizado ou de outro grupo sem responder', async () => {
  const dubleEstado = criarDubleEstado([]);
  const enviadas = [];
  let publicou = false;

  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async (g, t) => enviadas.push({ g, t }) },
    publicarCorrecao: async () => {
      publicou = true;
      return { ok: true, publicado: true, integrado: true };
    },
    lerComando,
    ...dubleEstado,
    formatarAviso: criarDubleFormatarAviso().formatarAviso,
  });

  const r1 = await processar(criarPayloadGrupo({ participante: '5521888888888@s.whatsapp.net' }));
  const r2 = await processar(criarPayloadGrupo({ grupoJid: 'outro@g.us' }));

  assert.equal(r1.ignorado, true);
  assert.equal(r2.ignorado, true);
  assert.equal(dubleEstado.chamadas.length, 0);
  assert.equal(enviadas.length, 0);
  assert.equal(publicou, false);
});

test('processador recusa código inexistente, vencido, usado, desatualizado e fora_de_ordem sem publicar', async () => {
  const agora = new Date('2026-12-12T18:00:00.000Z');
  const dubleEstado = criarDubleEstado([
    { codigo: 'VENC', tenant: 't1', branch: 'b1', base: 'm1', workflows: ['wf-1'], criadaEm: '2026-12-10T10:00:00.000Z', status: 'pendente' },
    { codigo: 'USAD', tenant: 't1', branch: 'b2', base: 'm1', workflows: ['wf-1'], criadaEm: '2026-12-12T12:00:00.000Z', status: 'publicada' },
    { codigo: 'DESA', tenant: 't1', branch: 'b3', base: 'm1', workflows: ['wf-1'], criadaEm: '2026-12-12T12:00:00.000Z', status: 'desatualizada' },
    { codigo: 'PRIA', tenant: 't1', branch: 'b4', base: 'm1', workflows: ['wf-1'], criadaEm: '2026-12-12T13:00:00.000Z', status: 'pendente' },
    { codigo: 'SEG2', tenant: 't1', branch: 'b5', base: 'm1', workflows: ['wf-2'], criadaEm: '2026-12-12T14:00:00.000Z', status: 'pendente' },
  ]);
  const { avisos, formatarAviso } = criarDubleFormatarAviso();
  const enviadas = [];
  let publicacoes = 0;

  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async (g, t) => enviadas.push({ g, t }) },
    publicarCorrecao: async () => {
      publicacoes += 1;
      return { ok: true, publicado: true, integrado: true };
    },
    lerComando,
    ...dubleEstado,
    formatarAviso,
    agora: () => agora,
  });

  const casos = [
    ['XXXX', 'inexistente'],
    ['VENC', 'vencido'],
    ['USAD', 'usado'],
    ['DESA', 'desatualizado'],
    ['SEG2', 'fora_de_ordem'],
  ];

  for (const [codigo, motivoEsperado] of casos) {
    const res = await processar(criarPayloadGrupo({ texto: `publicar ${codigo}` }));
    assert.equal(res.ok, false);
    assert.equal(res.motivo, motivoEsperado);
  }

  assert.equal(publicacoes, 0);
  assert.equal(enviadas.length, casos.length);
  assert.equal(avisos.length, casos.length);
  for (const aviso of avisos) {
    assert.equal(aviso.tipo, 'recusado');
    assert.ok(aviso.dados.motivo);
  }
});

test('processador com recusar válido atualiza estado e avisa grupo sem publicar', async () => {
  const dubleEstado = criarDubleEstado([
    { codigo: 'F7K2', tenant: 'nb_bronze', branch: 'b1', base: 'm1', workflows: ['wf-1'], criadaEm: '2026-12-11T17:00:00.000Z', status: 'pendente' },
  ]);
  const { avisos, formatarAviso } = criarDubleFormatarAviso();
  const enviadas = [];
  let publicou = false;

  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async (g, t) => enviadas.push({ g, t }) },
    publicarCorrecao: async () => {
      publicou = true;
      return { ok: true, publicado: true, integrado: true };
    },
    lerComando,
    ...dubleEstado,
    formatarAviso,
    agora: () => new Date('2026-12-11T18:00:00.000Z'),
  });

  const res = await processar(criarPayloadGrupo({ texto: 'recusar F7K2' }));

  assert.equal(res.ok, true);
  assert.equal(res.acao, 'recusar');
  assert.equal(publicou, false);
  assert.equal(dubleEstado.estado.correcoes[0].status, 'recusada');
  assert.equal(enviadas.length, 1);
  assert.equal(avisos[0].tipo, 'recusado');
  assert.equal(avisos[0].dados.codigo, 'F7K2');
});

test('processador após publicar marca pendente do mesmo workflow como desatualizada e avisa o grupo', async () => {
  const dubleEstado = criarDubleEstado([
    { codigo: 'F7K2', tenant: 'nb_bronze', branch: 'vigia/1', base: 'abc', workflows: ['wf-core'], criadaEm: '2026-12-11T16:00:00.000Z', status: 'pendente' },
    { codigo: 'K9M3', tenant: 'clinica_x', branch: 'vigia/2', base: 'abc', workflows: ['wf-core'], criadaEm: '2026-12-11T17:00:00.000Z', status: 'pendente' },
    { codigo: 'P4Q5', tenant: 'outro', branch: 'vigia/3', base: 'def', workflows: ['wf-isolado'], criadaEm: '2026-12-11T17:30:00.000Z', status: 'pendente' },
  ]);
  const { avisos, formatarAviso } = criarDubleFormatarAviso();
  const enviadas = [];
  const logs = [];

  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async (g, t) => enviadas.push({ g, t }) },
    publicarCorrecao: async () => ({
      ok: true,
      publicado: true,
      integrado: true,
      antes: 'wf-core:v10',
      depois: 'wf-core:v11',
      rollback: 'Reativar wf-core:v10',
      workflowsPublicados: ['wf-core'],
    }),
    lerComando,
    ...dubleEstado,
    formatarAviso,
    agora: () => new Date('2026-12-11T18:00:00.000Z'),
    aoLog: (msg) => logs.push(msg),
  });

  const res = await processar(criarPayloadGrupo({ texto: 'publicar F7K2' }));

  assert.equal(res.ok, true);
  assert.equal(res.publicado, true);
  assert.equal(res.integrado, true);
  assert.equal(dubleEstado.estado.correcoes[0].status, 'publicada');
  assert.equal(dubleEstado.estado.correcoes[1].status, 'desatualizada');
  assert.equal(dubleEstado.estado.correcoes[2].status, 'pendente');

  assert.equal(enviadas.length, 1);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].tipo, 'publicado');
  assert.equal(avisos[0].dados.codigo, 'F7K2');
  assert.deepEqual(avisos[0].dados.desatualizadas.map((c) => c.codigo), ['K9M3']);
  // Versões e como voltar atrás ficam no log do serviço.
  assert.ok(logs.some((l) => /F7K2[\s\S]*wf-core:v10[\s\S]*wf-core:v11[\s\S]*Reativar wf-core:v10/.test(l)));
});

test('processador com conflito_dev marca publicada, roda marcarDesatualizadas e envia apenas aviso conflito_dev', async () => {
  const dubleEstado = criarDubleEstado([
    { codigo: 'F7K2', tenant: 'nb_bronze', branch: 'vigia/1', base: 'abc', workflows: ['wf-core'], criadaEm: '2026-12-11T16:00:00.000Z', status: 'pendente' },
    { codigo: 'K9M3', tenant: 'clinica_x', branch: 'vigia/2', base: 'abc', workflows: ['wf-core'], criadaEm: '2026-12-11T17:00:00.000Z', status: 'pendente' },
  ]);
  const { avisos, formatarAviso } = criarDubleFormatarAviso();
  const enviadas = [];

  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async (g, t) => enviadas.push({ g, t }) },
    publicarCorrecao: async () => ({
      ok: false,
      publicado: true,
      integrado: false,
      etapa: 'conflito_dev',
      antes: 'wf-core:v10',
      depois: 'wf-core:v11',
      rollback: 'Reativar wf-core:v10',
      workflowsPublicados: ['wf-core'],
    }),
    lerComando,
    ...dubleEstado,
    formatarAviso,
    agora: () => new Date('2026-12-11T18:00:00.000Z'),
  });

  const res = await processar(criarPayloadGrupo({ texto: 'publicar F7K2' }));

  assert.equal(res.publicado, true);
  assert.equal(res.integrado, false);
  assert.equal(dubleEstado.estado.correcoes[0].status, 'publicada');
  assert.equal(dubleEstado.estado.correcoes[1].status, 'desatualizada');
  assert.equal(enviadas.length, 1);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].tipo, 'conflito_dev');
  assert.equal(avisos[0].dados.codigo, 'F7K2');
  assert.equal(avisos[0].dados.branch, 'vigia/1');
});

test('processador com falha antes ou no apply (publicado false) marca falhou, não marca desatualizadas e envia falha_publicacao', async () => {
  const dubleEstado = criarDubleEstado([
    { codigo: 'F7K2', tenant: 'nb_bronze', branch: 'vigia/1', base: 'abc', workflows: ['wf-core'], criadaEm: '2026-12-11T16:00:00.000Z', status: 'pendente' },
    { codigo: 'K9M3', tenant: 'clinica_x', branch: 'vigia/2', base: 'abc', workflows: ['wf-core'], criadaEm: '2026-12-11T17:00:00.000Z', status: 'pendente' },
  ]);
  const { avisos, formatarAviso } = criarDubleFormatarAviso();
  const enviadas = [];

  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async (g, t) => enviadas.push({ g, t }) },
    publicarCorrecao: async () => ({
      ok: false,
      publicado: false,
      integrado: false,
      etapa: 'apply',
      detalhe: 'CONCURRENT_EDIT: wf-core',
    }),
    lerComando,
    ...dubleEstado,
    formatarAviso,
    agora: () => new Date('2026-12-11T18:00:00.000Z'),
  });

  const res = await processar(criarPayloadGrupo({ texto: 'publicar F7K2' }));

  assert.equal(res.publicado, false);
  assert.equal(dubleEstado.estado.correcoes[0].status, 'falhou');
  assert.equal(dubleEstado.estado.correcoes[1].status, 'pendente');
  assert.equal(
    dubleEstado.chamadas.some((c) => c.tipo === 'marcarDesatualizadas'),
    false
  );
  assert.equal(enviadas.length, 1);
  assert.equal(avisos[0].tipo, 'falha_publicacao');
  assert.equal(avisos[0].dados.etapa, 'apply');
});

test('processador com falha no push após apply (publicado true) marca publicada, roda marcarDesatualizadas e envia falha_publicacao', async () => {
  const segredo = 'n8n_key_secreta_999';
  const dubleEstado = criarDubleEstado([
    { codigo: 'F7K2', tenant: 'nb_bronze', branch: 'vigia/1', base: 'abc', workflows: ['wf-core'], criadaEm: '2026-12-11T16:00:00.000Z', status: 'pendente' },
    { codigo: 'K9M3', tenant: 'clinica_x', branch: 'vigia/2', base: 'abc', workflows: ['wf-core'], criadaEm: '2026-12-11T17:00:00.000Z', status: 'pendente' },
  ]);
  const { avisos, formatarAviso } = criarDubleFormatarAviso();
  const enviadas = [];

  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async (g, t) => enviadas.push({ g, t }) },
    publicarCorrecao: async () => ({
      ok: false,
      publicado: true,
      integrado: false,
      etapa: 'push',
      detalhe: `erro remoto com ${segredo}`,
      antes: 'wf-core:v10',
      depois: 'wf-core:v11',
      rollback: 'Reativar wf-core:v10',
      workflowsPublicados: ['wf-core'],
    }),
    lerComando,
    ...dubleEstado,
    formatarAviso,
    segredos: [segredo],
    agora: () => new Date('2026-12-11T18:00:00.000Z'),
  });

  const res = await processar(criarPayloadGrupo({ texto: 'publicar F7K2' }));

  assert.equal(res.publicado, true);
  assert.equal(res.integrado, false);
  assert.equal(dubleEstado.estado.correcoes[0].status, 'publicada');
  assert.equal(dubleEstado.estado.correcoes[1].status, 'desatualizada');
  assert.equal(avisos[0].tipo, 'falha_publicacao');
  assert.equal(avisos[0].dados.etapa, 'push');
  assert.equal(enviadas[0].t.includes(segredo), false);
});

function payloadCitandoRobo(texto) {
  return {
    event: 'messages.upsert',
    data: {
      key: { remoteJid: '120363000000000000@g.us', participant: '5511999999999@s.whatsapp.net', fromMe: false, id: 'MSG-1' },
      message: { extendedTextMessage: { text: texto, contextInfo: { stanzaId: 'R0' } } },
    },
  };
}

test('publicador entrega conversa ao conversador e comando ao fluxo de publicação', async () => {
  const { lerAutorizados } = require('../lib/whatsapp.cjs');
  const dubleEstado = criarDubleEstado([]);
  const recebidas = [];
  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: lerAutorizados('João:5511999999999'),
    roboIds: ['5511000000000@s.whatsapp.net'],
    whatsapp: { enviarTexto: async () => ({ id: null }) },
    conversador: { receber: async (m) => { recebidas.push(m); } },
    ...dubleEstado,
    formatarAviso: criarDubleFormatarAviso().formatarAviso,
  });

  const r1 = await processar(payloadCitandoRobo('por que isso aconteceu?'));
  assert.equal(r1.conversa, true);
  assert.equal(recebidas.length, 1);
  assert.equal(recebidas[0].autor.nome, 'João');
  assert.equal(recebidas[0].citadaId, 'R0');
  assert.equal(dubleEstado.chamadas.length, 0);

  const r2 = await processar(criarPayloadGrupo({ texto: 'recusar F7K2' }));
  assert.equal(r2.ignorado, undefined);
  assert.equal(recebidas.length, 1);
  const decisao = dubleEstado.chamadas.find((c) => c.tipo === 'decidirCorrecao');
  assert.equal(decisao.codigo, 'F7K2');
});

test('comando que quebra no meio responde a pessoa, dizendo se algo pode ter ido ao ar', async () => {
  const correcao = { codigo: 'F7K2', tenant: 'nb_bronze', branch: 'b1', base: 'm1', workflows: ['wf-1'], criadaEm: '2026-12-11T17:00:00.000Z', status: 'pendente' };
  const montar = (extras) => {
    const { avisos, formatarAviso } = criarDubleFormatarAviso();
    const processar = criarProcessadorComandos({
      estadoArquivo: '/tmp/estado.json',
      grupoJid: '120363000000000000@g.us',
      autorizados: ['5511999999999'],
      whatsapp: { enviarTexto: async () => ({ id: null }) },
      publicarCorrecao: async () => ({ ok: true, publicado: true, integrado: true }),
      lerComando,
      ...criarDubleEstado([{ ...correcao }]),
      formatarAviso,
      agora: () => new Date('2026-12-11T18:00:00.000Z'),
      ...extras,
    });
    return { avisos, processar };
  };

  const antes = montar({ atualizarEstado: () => { throw new Error('trava do estado ocupada'); } });
  await assert.rejects(() => antes.processar(criarPayloadGrupo({ texto: 'publicar F7K2' })), /trava/);
  assert.deepEqual(antes.avisos.map((a) => [a.tipo, a.dados.incerto]), [['comando_falhou', false]]);

  const depois = montar({ concluirPublicacao: () => { throw new Error('disco cheio'); } });
  await assert.rejects(() => depois.processar(criarPayloadGrupo({ texto: 'publicar F7K2' })), /disco cheio/);
  assert.deepEqual(depois.avisos.map((a) => [a.tipo, a.dados.incerto]), [['comando_falhou', true]]);
});

test('mensagem que o WhatsApp entrega em dobro é atendida uma vez só', async () => {
  const recebidas = [];
  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async () => ({ id: null }) },
    conversador: { receber: async (m) => { recebidas.push(m.texto); } },
    ...criarDubleEstado([]),
    formatarAviso: criarDubleFormatarAviso().formatarAviso,
  });
  await processar(payloadCitandoRobo('e aí?'));
  const segunda = await processar(payloadCitandoRobo('e aí?'));
  assert.deepEqual(recebidas, ['e aí?']);
  assert.equal(segunda.ignorado, true);
});

test('aviso de publicado leva o nome de quem aprovou, não o número', async () => {
  const { lerAutorizados } = require('../lib/whatsapp.cjs');
  const { avisos, formatarAviso } = criarDubleFormatarAviso();
  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: lerAutorizados('João:5511999999999'),
    whatsapp: { enviarTexto: async () => ({ id: null }) },
    publicarCorrecao: async () => ({ ok: true, publicado: true, integrado: true }),
    ...criarDubleEstado([
      { codigo: 'F7K2', tenant: 'nb_bronze', branch: 'b1', base: 'm1', workflows: ['wf-1'], criadaEm: '2026-12-11T17:00:00.000Z', status: 'pendente' },
    ]),
    formatarAviso,
    agora: () => new Date('2026-12-11T18:00:00.000Z'),
  });
  await processar(criarPayloadGrupo({ texto: 'publicar F7K2' }));
  assert.equal(avisos[0].dados.autorNome, 'João');
});

test('processador marca conversa como imediata só quando há conversador', () => {
  const base = {
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async () => ({ id: null }) },
    ...criarDubleEstado([]),
  };
  const comConversa = criarProcessadorComandos({ ...base, conversador: { receber: async () => {} } });
  assert.equal(comConversa.ehImediato(payloadCitandoRobo('parar')), true);
  assert.equal(comConversa.ehImediato(criarPayloadGrupo({ texto: 'publicar F7K2' })), false);
  const semConversa = criarProcessadorComandos(base);
  assert.equal(semConversa.ehImediato(payloadCitandoRobo('parar')), false);
});

test('sem conversador a conversa é ignorada', async () => {
  const dubleEstado = criarDubleEstado([]);
  const enviadas = [];
  const processar = criarProcessadorComandos({
    estadoArquivo: '/tmp/estado.json',
    grupoJid: '120363000000000000@g.us',
    autorizados: ['5511999999999'],
    whatsapp: { enviarTexto: async (g, t) => { enviadas.push(t); return { id: null }; } },
    ...dubleEstado,
    formatarAviso: criarDubleFormatarAviso().formatarAviso,
  });
  const r = await processar(payloadCitandoRobo('e agora?'));
  assert.equal(r.ignorado, true);
  assert.equal(enviadas.length, 0);
  assert.equal(dubleEstado.chamadas.length, 0);
});
