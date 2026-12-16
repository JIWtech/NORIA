'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const {
  criarClienteSupabase,
  criarClienteN8n,
  coletarErros,
  agruparPorAssinatura,
} = require('../lib/coleta.cjs');

/**
 * Cria um dublê de fetch que recusa qualquer método diferente de GET
 * e registra todas as chamadas recebidas.
 */
function criarFetchSomenteLeitura(responder) {
  const chamadas = [];
  async function fetchImpl(url, opcoes = {}) {
    const metodo = (opcoes.method || 'GET').toUpperCase();
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(metodo) || metodo !== 'GET') {
      assert.fail(`Método HTTP proibido na coleta: ${metodo} (${url})`);
    }
    chamadas.push({ url, opcoes });
    const resposta = await responder(url, opcoes, chamadas.length - 1);
    const status = resposta.status ?? 200;
    const ok = resposta.ok ?? (status >= 200 && status < 300);
    return {
      ok,
      status,
      async json() {
        return resposta.body;
      },
      async text() {
        return typeof resposta.body === 'string'
          ? resposta.body
          : JSON.stringify(resposta.body ?? '');
      },
    };
  }
  return { fetchImpl, chamadas };
}

/**
 * Cria um dublê de fetch que nunca responde e rejeita quando o AbortSignal dispara.
 */
function criarFetchQueEstouraTempo() {
  return async function fetchImpl(_url, opcoes = {}) {
    assert.ok(opcoes.signal instanceof AbortSignal, 'esperava AbortSignal no fetch');
    return new Promise((_resolve, reject) => {
      const aoAbortar = () => {
        reject(
          opcoes.signal.reason ||
            Object.assign(new Error('timeout'), { name: 'TimeoutError' }),
        );
      };
      if (opcoes.signal.aborted) {
        aoAbortar();
        return;
      }
      opcoes.signal.addEventListener('abort', aoAbortar, { once: true });
    });
  };
}

describe('criarClienteSupabase', () => {
  test('envia apenas GET no PostgREST com cabeçalhos de autenticação', async () => {
    const { fetchImpl, chamadas } = criarFetchSomenteLeitura(() => ({
      body: [{ id: 1 }],
    }));

    const supabase = criarClienteSupabase({
      url: 'https://exemplo.supabase.co/',
      chave: 'segredo-supabase-123',
      fetchImpl,
    });

    const linhas = await supabase.select('channel_events', 'select=id&limit=10');

    assert.deepEqual(linhas, [{ id: 1 }]);
    assert.equal(chamadas.length, 1);
    assert.equal(
      chamadas[0].url,
      'https://exemplo.supabase.co/rest/v1/channel_events?select=id&limit=10',
    );
    assert.equal(chamadas[0].opcoes.method, 'GET');
    assert.equal(chamadas[0].opcoes.headers.apikey, 'segredo-supabase-123');
    assert.equal(
      chamadas[0].opcoes.headers.Authorization,
      'Bearer segredo-supabase-123',
    );
  });

  test('expõe somente leitura e nunca faz POST, PATCH ou DELETE', () => {
    const { fetchImpl } = criarFetchSomenteLeitura(() => ({ body: [] }));
    const supabase = criarClienteSupabase({
      url: 'https://exemplo.supabase.co',
      chave: 'chave-teste',
      fetchImpl,
    });

    assert.deepEqual(Object.keys(supabase), ['select']);
  });

  test('erro HTTP do Supabase nunca expõe a chave secreta', async () => {
    const segredo = 'sb-service-role-super-secreto';
    const { fetchImpl } = criarFetchSomenteLeitura(() => ({
      status: 500,
      ok: false,
      body: 'erro interno',
    }));

    const supabase = criarClienteSupabase({
      url: 'https://exemplo.supabase.co',
      chave: segredo,
      fetchImpl,
    });

    await assert.rejects(
      () => supabase.select('channel_events', 'select=id'),
      (erro) => {
        assert.match(erro.message, /500/);
        assert.ok(!erro.message.includes(segredo));
        return true;
      },
    );
  });

  test('tempo esgotado ao consultar Supabase gera erro claro sem URL nem chave', async () => {
    const urlSecreta = 'https://privado.supabase.co';
    const chaveSecreta = 'sb-chave-secreta-timeout';
    const supabase = criarClienteSupabase({
      url: urlSecreta,
      chave: chaveSecreta,
      fetchImpl: criarFetchQueEstouraTempo(),
      timeoutMs: 20,
    });

    await assert.rejects(
      () => supabase.select('channel_events', 'select=id'),
      (erro) => {
        assert.equal(erro.message, 'Tempo esgotado ao consultar Supabase');
        assert.ok(!erro.message.includes(urlSecreta));
        assert.ok(!erro.message.includes(chaveSecreta));
        return true;
      },
    );
  });
});

describe('criarClienteN8n', () => {
  test('pagina execuções com erro via nextCursor, lista sem includeData e busca detalhe só das novas', async () => {
    const desde = new Date('2026-12-11T12:00:00.000Z');
    const paginas = [
      {
        data: [
          { id: '103', workflowId: 'wf-core', startedAt: '2026-12-11T12:30:00.000Z' },
          { id: '102', workflowId: 'wf-core', startedAt: '2026-12-11T12:15:00.000Z' },
        ],
        nextCursor: 'cursor-p2',
      },
      {
        data: [
          { id: '101', workflowId: 'wf-ext', startedAt: '2026-12-11T12:05:00.000Z' },
          { id: '100', workflowId: 'wf-ext', startedAt: '2026-12-11T11:59:00.000Z' },
        ],
        nextCursor: 'cursor-p3-nao-deve-buscar',
      },
    ];

    let paginaAtual = 0;
    let detalhesEmVoo = 0;
    let maxDetalhesEmVoo = 0;

    const { fetchImpl, chamadas } = criarFetchSomenteLeitura(async (url) => {
      if (url.includes('/api/v1/executions?')) {
        const body = paginas[paginaAtual];
        paginaAtual += 1;
        return { body };
      }

      const matchDetalhe = url.match(/\/api\/v1\/executions\/([^?]+)\?includeData=true$/);
      if (matchDetalhe) {
        detalhesEmVoo += 1;
        maxDetalhesEmVoo = Math.max(maxDetalhesEmVoo, detalhesEmVoo);
        await new Promise((resolve) => setImmediate(resolve));
        detalhesEmVoo -= 1;

        const id = decodeURIComponent(matchDetalhe[1]);
        const origem = paginas.flatMap((p) => p.data).find((e) => e.id === id);
        return {
          body: {
            ...origem,
            data: {
              resultError: {
                message: `Erro na execução ${id}`,
                node: { name: 'NoTeste' },
              },
            },
          },
        };
      }

      return { status: 404, ok: false, body: 'nao encontrado' };
    });

    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com/',
      chave: 'chave-n8n-xyz',
      fetchImpl,
    });

    const execucoes = await n8n.execucoesComErro(desde);

    assert.equal(chamadas.length, 5);
    assert.equal(
      chamadas[0].url,
      'https://n8n.exemplo.com/api/v1/executions?status=error&limit=100',
    );
    assert.equal(
      chamadas[1].url,
      'https://n8n.exemplo.com/api/v1/executions?status=error&limit=100&cursor=cursor-p2',
    );
    assert.equal(
      chamadas[2].url,
      'https://n8n.exemplo.com/api/v1/executions/101?includeData=true',
    );
    assert.equal(
      chamadas[3].url,
      'https://n8n.exemplo.com/api/v1/executions/102?includeData=true',
    );
    assert.equal(
      chamadas[4].url,
      'https://n8n.exemplo.com/api/v1/executions/103?includeData=true',
    );
    assert.ok(!chamadas.some((c) => c.url.includes('/executions/100')));
    assert.equal(maxDetalhesEmVoo, 1);
    assert.equal(chamadas[0].opcoes.headers['X-N8N-API-KEY'], 'chave-n8n-xyz');
    assert.deepEqual(
      execucoes.map((e) => e.id),
      ['101', '102', '103'],
    );
    assert.equal(execucoes[0].data.resultError.message, 'Erro na execução 101');
  });

  test('limita busca de detalhes no n8n a 50 execuções e mantém as demais sem detalhe', async () => {
    const desde = new Date('2026-12-11T12:00:00.000Z');
    const lista55 = Array.from({ length: 55 }, (_, indice) => ({
      id: `exec-${indice + 1}`,
      workflowId: 'wf-core',
      startedAt: new Date(desde.getTime() + (indice + 1) * 1000).toISOString(),
    }));

    const { fetchImpl, chamadas } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/api/v1/executions?')) {
        return { body: { data: lista55, nextCursor: null } };
      }
      const matchDetalhe = url.match(/\/api\/v1\/executions\/([^?]+)\?includeData=true$/);
      if (matchDetalhe) {
        const id = decodeURIComponent(matchDetalhe[1]);
        const origem = lista55.find((e) => e.id === id);
        return {
          body: {
            ...origem,
            data: {
              resultError: {
                message: `Falha ${id}`,
                node: { name: 'Compositor' },
              },
            },
          },
        };
      }
      return { status: 404, ok: false, body: 'nao encontrado' };
    });

    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });

    const execucoes = await n8n.execucoesComErro(desde);
    const chamadasDetalhe = chamadas.filter((c) => c.url.includes('includeData=true'));

    assert.equal(chamadas.length, 51);
    assert.equal(chamadasDetalhe.length, 50);
    assert.equal(execucoes.length, 55);
    assert.equal(execucoes[49].data.resultError.message, 'Falha exec-50');
    assert.equal(execucoes[50].data, null);
    assert.equal(execucoes[54].data, null);

    // Garante que mapearExecucaoN8n usa 'erro_sem_mensagem' para execuções sem detalhe
    // e que o teto de 50 detalhes marca truncado com ateQuando na 50ª execução detalhada
    const supabaseVazio = { select: async () => [] };
    const n8nFixo = { execucoesComErro: async () => execucoes };
    const { ocorrencias, truncado, ateQuando } = await coletarErros({
      supabase: supabaseVazio,
      n8n: n8nFixo,
      desde,
    });

    assert.equal(truncado, true);
    assert.deepEqual(ateQuando, new Date(desde.getTime() + 50 * 1000));
    const oc50 = ocorrencias.find((o) => o.execucaoId === 'exec-50');
    const oc51 = ocorrencias.find((o) => o.execucaoId === 'exec-51');
    assert.equal(oc50.tenant, null);
    assert.equal(oc50.assinatura, 'n8n:wf-core:Compositor:Falha exec-50');
    assert.equal(oc51.tenant, null);
    assert.equal(oc51.assinatura, 'n8n:wf-core:desconhecido:erro_sem_mensagem');
  });

  test('filtra execuções do n8n por stoppedAt quando presente, com fallback para startedAt', async () => {
    const desde = new Date('2026-12-11T12:00:00.000Z');
    const paginas = [
      {
        data: [
          {
            id: 'exec-stopped-depois',
            workflowId: 'wf-core',
            startedAt: '2026-12-11T11:55:00.000Z',
            stoppedAt: '2026-12-11T12:05:00.000Z',
          },
          {
            id: 'exec-sem-stopped',
            workflowId: 'wf-core',
            startedAt: '2026-12-11T12:03:00.000Z',
          },
          {
            id: 'exec-antiga',
            workflowId: 'wf-core',
            startedAt: '2026-12-11T11:50:00.000Z',
            stoppedAt: '2026-12-11T11:59:00.000Z',
          },
        ],
        nextCursor: 'cursor-ignorado',
      },
    ];

    let paginaAtual = 0;
    const { fetchImpl, chamadas } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/api/v1/executions?')) {
        const body = paginas[paginaAtual];
        paginaAtual += 1;
        return { body };
      }
      const matchDetalhe = url.match(/\/api\/v1\/executions\/([^?]+)\?includeData=true$/);
      if (matchDetalhe) {
        const id = decodeURIComponent(matchDetalhe[1]);
        const origem = paginas[0].data.find((e) => e.id === id);
        return {
          body: {
            ...origem,
            data: {
              resultError: {
                message: `Erro ${id}`,
                node: { name: 'NoFiltro' },
              },
            },
          },
        };
      }
      return { status: 404, ok: false, body: 'nao encontrado' };
    });

    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });

    const execucoes = await n8n.execucoesComErro(desde);

    assert.equal(paginaAtual, 1);
    assert.deepEqual(
      execucoes.map((e) => e.id),
      ['exec-sem-stopped', 'exec-stopped-depois'],
    );
    assert.ok(!chamadas.some((c) => c.url.includes('cursor-ignorado')));

    const supabaseVazio = { select: async () => [] };
    const { ocorrencias } = await coletarErros({
      supabase: supabaseVazio,
      n8n: { execucoesComErro: async () => execucoes },
      desde,
    });

    const ocStopped = ocorrencias.find((o) => o.execucaoId === 'exec-stopped-depois');
    const ocStarted = ocorrencias.find((o) => o.execucaoId === 'exec-sem-stopped');
    assert.deepEqual(ocStopped.quando, new Date('2026-12-11T12:05:00.000Z'));
    assert.deepEqual(ocStarted.quando, new Date('2026-12-11T12:03:00.000Z'));
  });

  test('falha HTTP 404 no detalhe de uma execução vira ocorrência sem detalhe sem derrubar a coleta', async () => {
    const desde = new Date('2026-12-11T12:00:00.000Z');
    const lista = [
      { id: 'exec-ok-1', workflowId: 'wf-core', stoppedAt: '2026-12-11T12:10:00.000Z' },
      { id: 'exec-404', workflowId: 'wf-core', stoppedAt: '2026-12-11T12:08:00.000Z' },
      { id: 'exec-ok-2', workflowId: 'wf-ext', stoppedAt: '2026-12-11T12:06:00.000Z' },
    ];

    const { fetchImpl } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/api/v1/executions?')) {
        return { body: { data: lista, nextCursor: null } };
      }
      if (url.endsWith('/api/v1/executions/exec-404?includeData=true')) {
        return { status: 404, ok: false, body: 'nao encontrado' };
      }
      const matchDetalhe = url.match(/\/api\/v1\/executions\/([^?]+)\?includeData=true$/);
      if (matchDetalhe) {
        const id = decodeURIComponent(matchDetalhe[1]);
        const origem = lista.find((e) => e.id === id);
        return {
          body: {
            ...origem,
            data: {
              resultError: {
                message: `Falha ${id}`,
                node: { name: 'Compositor' },
              },
            },
          },
        };
      }
      return { status: 404, ok: false, body: 'nao encontrado' };
    });

    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });

    const supabaseVazio = { select: async () => [] };
    const { ocorrencias, truncado, ateQuando } = await coletarErros({
      supabase: supabaseVazio,
      n8n,
      desde,
    });

    assert.equal(truncado, false);
    assert.equal(ateQuando, null);
    assert.equal(ocorrencias.length, 3);

    const ocOk1 = ocorrencias.find((o) => o.execucaoId === 'exec-ok-1');
    const oc404 = ocorrencias.find((o) => o.execucaoId === 'exec-404');
    const ocOk2 = ocorrencias.find((o) => o.execucaoId === 'exec-ok-2');

    assert.equal(ocOk1.assinatura, 'n8n:wf-core:Compositor:Falha exec-ok-1');
    assert.equal(oc404.origem, 'n8n');
    assert.equal(oc404.tenant, null);
    assert.equal(oc404.assinatura, 'n8n:wf-core:desconhecido:erro_sem_mensagem');
    assert.equal(oc404.detalhe.message, null);
    assert.equal(ocOk2.assinatura, 'n8n:wf-ext:Compositor:Falha exec-ok-2');
  });

  test('tempo esgotado no detalhe de uma execução vira ocorrência sem detalhe e segue coletando as demais', async () => {
    const desde = new Date('2026-12-11T12:00:00.000Z');
    const lista = [
      { id: 'exec-lenta', workflowId: 'wf-core', stoppedAt: '2026-12-11T12:10:00.000Z' },
      { id: 'exec-rapida', workflowId: 'wf-core', stoppedAt: '2026-12-11T12:08:00.000Z' },
    ];
    const fetchTimeout = criarFetchQueEstouraTempo();

    async function fetchImpl(url, opcoes = {}) {
      if (url.endsWith('/api/v1/executions/exec-lenta?includeData=true')) {
        return fetchTimeout(url, opcoes);
      }
      if (url.includes('/api/v1/executions?')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { data: lista, nextCursor: null };
          },
        };
      }
      if (url.endsWith('/api/v1/executions/exec-rapida?includeData=true')) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              ...lista[1],
              data: {
                resultError: {
                  message: 'Erro rapido',
                  node: { name: 'Auditor' },
                },
              },
            };
          },
        };
      }
      return { ok: false, status: 404, async json() { return {}; } };
    }

    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
      timeoutMs: 20,
    });

    const supabaseVazio = { select: async () => [] };
    const { ocorrencias, truncado, ateQuando } = await coletarErros({
      supabase: supabaseVazio,
      n8n,
      desde,
    });

    assert.equal(truncado, false);
    assert.equal(ateQuando, null);
    assert.equal(ocorrencias.length, 2);

    const ocLenta = ocorrencias.find((o) => o.execucaoId === 'exec-lenta');
    const ocRapida = ocorrencias.find((o) => o.execucaoId === 'exec-rapida');
    assert.equal(ocLenta.tenant, null);
    assert.equal(ocLenta.assinatura, 'n8n:wf-core:desconhecido:erro_sem_mensagem');
    assert.equal(ocRapida.tenant, null);
    assert.equal(ocRapida.assinatura, 'n8n:wf-core:Auditor:Erro rapido');
  });

  test('erro HTTP do n8n nunca expõe a chave secreta', async () => {
    const segredo = 'n8n-api-key-muito-secreta';
    const { fetchImpl } = criarFetchSomenteLeitura(() => ({
      status: 401,
      ok: false,
      body: 'unauthorized',
    }));

    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: segredo,
      fetchImpl,
    });

    await assert.rejects(
      () => n8n.execucoesComErro(new Date('2026-12-11T12:00:00.000Z')),
      (erro) => {
        assert.match(erro.message, /401/);
        assert.ok(!erro.message.includes(segredo));
        return true;
      },
    );
  });

  test('tempo esgotado ao consultar n8n gera erro claro sem URL nem chave', async () => {
    const urlSecreta = 'https://privado.n8n.exemplo.com';
    const chaveSecreta = 'n8n-chave-secreta-timeout';
    const n8n = criarClienteN8n({
      baseUrl: urlSecreta,
      chave: chaveSecreta,
      fetchImpl: criarFetchQueEstouraTempo(),
      timeoutMs: 20,
    });

    await assert.rejects(
      () => n8n.execucoesComErro(new Date('2026-12-11T12:00:00.000Z')),
      (erro) => {
        assert.equal(erro.message, 'Tempo esgotado ao consultar n8n');
        assert.ok(!erro.message.includes(urlSecreta));
        assert.ok(!erro.message.includes(chaveSecreta));
        return true;
      },
    );
  });
});

describe('coletarErros', () => {
  test('devolve o nome de cada cliente do cadastro', async () => {
    const supabase = {
      select: async (tabela) => (tabela === 'tenants'
        ? [{ id: 1, slug: 'clinica_nubia_oficial', name: 'NB Bronze' }, { id: 2, slug: 'sem_nome', name: ' ' }, { id: 3 }]
        : []),
    };
    const { nomes } = await coletarErros({
      supabase, n8n: { execucoesComErro: async () => [] }, desde: new Date('2026-12-11T13:00:00.000Z'),
    });
    assert.deepEqual(nomes, { clinica_nubia_oficial: 'NB Bronze' });
  });

  test('monta queries com filtro de data, tenants com nome e ai_error.neq."" codificado', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    const { fetchImpl, chamadas } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/rest/v1/tenants')) return { body: [] };
      if (url.includes('/rest/v1/channel_events')) return { body: [] };
      if (url.includes('/rest/v1/conversation_turn_queue')) return { body: [] };
      if (url.includes('/api/v1/executions')) return { body: { data: [], nextCursor: null } };
      return { status: 404, ok: false, body: 'nao encontrado' };
    });

    const supabase = criarClienteSupabase({
      url: 'https://exemplo.supabase.co',
      chave: 'chave-sb',
      fetchImpl,
    });
    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });

    const { ocorrencias, truncado, ateQuando } = await coletarErros({ supabase, n8n, desde });

    assert.deepEqual(ocorrencias, []);
    assert.equal(truncado, false);
    assert.equal(ateQuando, null);

    const urlTenants = chamadas.find((c) => c.url.includes('/tenants')).url;
    const urlEventos = chamadas.find((c) => c.url.includes('/channel_events')).url;
    const urlFila = chamadas.find((c) => c.url.includes('/conversation_turn_queue')).url;

    const isoCodificado = encodeURIComponent('2026-12-11T13:00:00.000Z');
    const orCodificado = encodeURIComponent(
      '(ai_error.neq."",ai_provider.in.(services_contingency,services_delivery_cancelled))',
    );

    assert.equal(urlTenants, 'https://exemplo.supabase.co/rest/v1/tenants?select=id,slug,name');
    assert.ok(urlEventos.includes(`created_at=gt.${isoCodificado}`));
    assert.ok(urlEventos.includes(`or=${orCodificado}`));
    assert.ok(decodeURIComponent(urlEventos).includes('ai_error.neq.""'));
    assert.ok(urlEventos.includes('order=created_at.asc'));
    assert.ok(urlEventos.includes('limit=1000'));

    assert.ok(urlFila.includes('phase=eq.review'));
    assert.ok(urlFila.includes(`updated_at=gt.${isoCodificado}`));
    assert.ok(urlFila.includes('order=updated_at.asc'));
    assert.ok(urlFila.includes('limit=1000'));
  });

  test('traduz tenant_id para slug via tabela tenants em eventos sem tenant_slug e na fila', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    const { fetchImpl } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/rest/v1/tenants')) {
        return {
          body: [
            { id: 'tid-nb', slug: 'nb-bronze' },
            { id: 'tid-odonto', slug: 'clinica-odonto' },
          ],
        };
      }
      if (url.includes('/channel_events')) {
        return {
          body: [
            {
              id: 'ev-sem-slug',
              tenant_id: 'tid-nb',
              tenant_slug: null,
              external_conversation_id: 'chat-nb',
              created_at: '2026-12-11T13:10:00.000Z',
              ai_provider: 'gemini',
              ai_error: 'GEMINI_TIMEOUT: demorou',
              message_text: 'Oi',
            },
          ],
        };
      }
      if (url.includes('/conversation_turn_queue')) {
        return {
          body: [
            {
              tenant_id: 'tid-odonto',
              channel_type: 'whatsapp',
              chat_id: 'chat-odonto',
              phase: 'review',
              updated_at: '2026-12-11T13:12:00.000Z',
            },
          ],
        };
      }
      return { body: { data: [], nextCursor: null } };
    });

    const supabase = criarClienteSupabase({
      url: 'https://exemplo.supabase.co',
      chave: 'chave-sb',
      fetchImpl,
    });
    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });

    const { ocorrencias, truncado, ateQuando } = await coletarErros({ supabase, n8n, desde });

    assert.equal(truncado, false);
    assert.equal(ateQuando, null);
    assert.equal(ocorrencias.length, 2);

    const evento = ocorrencias.find((o) => o.origem === 'evento');
    const fila = ocorrencias.find((o) => o.origem === 'fila');
    assert.equal(evento.tenant, 'nb-bronze');
    assert.equal(evento.assinatura, 'nb-bronze:GEMINI_TIMEOUT');
    assert.equal(fila.tenant, 'clinica-odonto');
    assert.equal(fila.assinatura, 'clinica-odonto:turno_em_revisao');
  });

  test('eventos de dois tenants com o mesmo código geram duas assinaturas distintas', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    const { fetchImpl } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/rest/v1/tenants')) {
        return {
          body: [
            { id: 'tid-nb', slug: 'nb-bronze' },
            { id: 'tid-odonto', slug: 'clinica-odonto' },
          ],
        };
      }
      if (url.includes('/channel_events')) {
        return {
          body: [
            {
              id: 'ev-1',
              tenant_id: 'tid-nb',
              tenant_slug: 'nb-bronze',
              external_conversation_id: '5521999990001@s.whatsapp.net',
              created_at: '2026-12-11T13:10:00.000Z',
              ai_provider: 'gemini',
              ai_error: 'GEMINI_TIMEOUT: demorou 20s',
              message_text: 'Oi',
            },
            {
              id: 'ev-2',
              tenant_id: 'tid-odonto',
              tenant_slug: 'clinica-odonto',
              external_conversation_id: '5511888880002@s.whatsapp.net',
              created_at: '2026-12-11T13:15:00.000Z',
              ai_provider: 'gemini',
              ai_error: 'GEMINI_TIMEOUT: demorou 18s',
              message_text: 'Quero agendar',
            },
          ],
        };
      }
      if (url.includes('/conversation_turn_queue')) return { body: [] };
      return { body: { data: [], nextCursor: null } };
    });

    const supabase = criarClienteSupabase({
      url: 'https://exemplo.supabase.co',
      chave: 'chave-sb',
      fetchImpl,
    });
    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });

    const { ocorrencias, truncado } = await coletarErros({ supabase, n8n, desde });

    assert.equal(truncado, false);
    assert.equal(ocorrencias.length, 2);
    assert.equal(ocorrencias[0].tenant, 'nb-bronze');
    assert.equal(ocorrencias[0].assinatura, 'nb-bronze:GEMINI_TIMEOUT');
    assert.equal(ocorrencias[0].conversa, '5521999990001@s.whatsapp.net');
    assert.equal(ocorrencias[0].detalhe.tenant_id, 'tid-nb');

    assert.equal(ocorrencias[1].tenant, 'clinica-odonto');
    assert.equal(ocorrencias[1].assinatura, 'clinica-odonto:GEMINI_TIMEOUT');
    assert.equal(ocorrencias[1].conversa, '5511888880002@s.whatsapp.net');
    assert.equal(ocorrencias[1].detalhe.tenant_id, 'tid-odonto');

    const grupos = agruparPorAssinatura(ocorrencias);
    assert.equal(grupos.length, 2);
  });

  test('ai_error vazio não entra quando ai_provider não é contingência nem cancelamento', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    const { fetchImpl } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/rest/v1/tenants')) {
        return { body: [{ id: 'tid-nb', slug: 'nb-bronze' }] };
      }
      if (url.includes('/channel_events')) {
        return {
          body: [
            {
              id: 'ev-vazio',
              tenant_id: 'tid-nb',
              tenant_slug: 'nb-bronze',
              external_conversation_id: 'chat-1',
              created_at: '2026-12-11T13:10:00.000Z',
              ai_provider: 'gemini',
              ai_error: '',
              message_text: 'Tudo certo',
            },
            {
              id: 'ev-espacos',
              tenant_id: 'tid-nb',
              tenant_slug: 'nb-bronze',
              external_conversation_id: 'chat-2',
              created_at: '2026-12-11T13:11:00.000Z',
              ai_provider: 'gemini',
              ai_error: '   ',
              message_text: 'Ok',
            },
            {
              id: 'ev-contingencia',
              tenant_id: 'tid-nb',
              tenant_slug: 'nb-bronze',
              external_conversation_id: 'chat-3',
              created_at: '2026-12-11T13:12:00.000Z',
              ai_provider: 'services_contingency',
              ai_error: '',
              message_text: 'Quero horário',
            },
          ],
        };
      }
      if (url.includes('/conversation_turn_queue')) return { body: [] };
      return { body: { data: [], nextCursor: null } };
    });

    const supabase = criarClienteSupabase({
      url: 'https://exemplo.supabase.co',
      chave: 'chave-sb',
      fetchImpl,
    });
    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });

    const { ocorrencias, truncado } = await coletarErros({ supabase, n8n, desde });

    assert.equal(truncado, false);
    assert.equal(ocorrencias.length, 1);
    assert.equal(ocorrencias[0].assinatura, 'nb-bronze:services_contingency');
    assert.equal(ocorrencias[0].conversa, 'chat-3');
  });

  test('coleta turnos em revisão na fila e execuções com erro no n8n', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    const { fetchImpl } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/rest/v1/tenants')) {
        return { body: [{ id: 'tid-nb', slug: 'nb-bronze' }] };
      }
      if (url.includes('/channel_events')) return { body: [] };
      if (url.includes('/conversation_turn_queue')) {
        return {
          body: [
            {
              tenant_id: 'tid-nb',
              channel_type: 'whatsapp',
              chat_id: '5521999990009@s.whatsapp.net',
              phase: 'review',
              updated_at: '2026-12-11T13:20:00.000Z',
            },
          ],
        };
      }
      if (url.includes('/api/v1/executions?')) {
        return {
          body: {
            data: [
              {
                id: 'exec-50',
                workflowId: 'wf-core',
                startedAt: '2026-12-11T13:25:00.000Z',
              },
              {
                id: 'exec-49',
                workflowId: 'wf-ext',
                startedAt: '2026-12-11T13:22:00.000Z',
              },
            ],
            nextCursor: null,
          },
        };
      }
      if (url.endsWith('/api/v1/executions/exec-50?includeData=true')) {
        return {
          body: {
            id: 'exec-50',
            workflowId: 'wf-core',
            startedAt: '2026-12-11T13:25:00.000Z',
            data: {
              resultError: {
                message: 'Falha ao chamar Gemini\nstack line 2',
                node: { name: 'Compositor' },
              },
            },
          },
        };
      }
      if (url.endsWith('/api/v1/executions/exec-49?includeData=true')) {
        return {
          body: {
            id: 'exec-49',
            workflowId: 'wf-ext',
            startedAt: '2026-12-11T13:22:00.000Z',
            data: {
              resultData: {
                error: {
                  message: 'Erro de contrato\ndetalhe interno',
                  node: { name: 'ExtensaoServicos' },
                },
              },
            },
          },
        };
      }
      return { status: 404, ok: false, body: 'nao encontrado' };
    });

    const supabase = criarClienteSupabase({
      url: 'https://exemplo.supabase.co',
      chave: 'chave-sb',
      fetchImpl,
    });
    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });

    const { ocorrencias, truncado, ateQuando } = await coletarErros({ supabase, n8n, desde });

    assert.equal(truncado, false);
    assert.equal(ateQuando, null);
    assert.equal(ocorrencias.length, 3);

    const fila = ocorrencias.find((o) => o.origem === 'fila');
    assert.equal(fila.tenant, 'nb-bronze');
    assert.equal(fila.assinatura, 'nb-bronze:turno_em_revisao');
    assert.equal(fila.conversa, '5521999990009@s.whatsapp.net');
    assert.deepEqual(fila.quando, new Date('2026-12-11T13:20:00.000Z'));

    const exec50 = ocorrencias.find((o) => o.execucaoId === 'exec-50');
    assert.equal(exec50.origem, 'n8n');
    assert.equal(exec50.tenant, null);
    assert.equal(exec50.assinatura, 'n8n:wf-core:Compositor:Falha ao chamar Gemini');

    const exec49 = ocorrencias.find((o) => o.execucaoId === 'exec-49');
    assert.equal(exec49.origem, 'n8n');
    assert.equal(exec49.tenant, null);
    assert.equal(exec49.assinatura, 'n8n:wf-ext:ExtensaoServicos:Erro de contrato');
  });

  test('marca truncado como true e calcula ateQuando quando consulta do Supabase retorna 1000 linhas', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    const milEventos = Array.from({ length: 1000 }, (_, indice) => ({
      id: `ev-${indice + 1}`,
      tenant_id: 'tid-nb',
      tenant_slug: 'nb-bronze',
      external_conversation_id: `chat-${indice + 1}`,
      created_at: new Date(desde.getTime() + (indice + 1) * 1000).toISOString(),
      ai_provider: 'services_contingency',
      ai_error: '',
      message_text: 'Oi',
    }));

    const { fetchImpl } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/rest/v1/tenants')) {
        return { body: [{ id: 'tid-nb', slug: 'nb-bronze' }] };
      }
      if (url.includes('/channel_events')) return { body: milEventos };
      if (url.includes('/conversation_turn_queue')) return { body: [] };
      return { body: { data: [], nextCursor: null } };
    });

    const supabase = criarClienteSupabase({
      url: 'https://exemplo.supabase.co',
      chave: 'chave-sb',
      fetchImpl,
    });
    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });

    const { ocorrencias, truncado, ateQuando } = await coletarErros({ supabase, n8n, desde });

    assert.equal(truncado, true);
    assert.equal(ocorrencias.length, 1000);
    assert.deepEqual(ateQuando, new Date(desde.getTime() + 1000 * 1000));
  });

  test('ateQuando usa o menor último instante entre as fontes truncadas e ignora fontes não truncadas', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    const milEventos = Array.from({ length: 1000 }, (_, indice) => ({
      id: `ev-${indice + 1}`,
      tenant_id: 'tid-nb',
      external_conversation_id: `chat-${indice + 1}`,
      created_at: new Date(desde.getTime() + (indice + 1) * 1000).toISOString(),
      ai_provider: 'services_contingency',
      ai_error: '',
      message_text: 'Oi',
    }));
    // Fila truncada termina mais cedo (1000 * 500ms = 500s após desde)
    const milFila = Array.from({ length: 1000 }, (_, indice) => ({
      tenant_id: 'tid-nb',
      channel_type: 'whatsapp',
      chat_id: `fila-${indice + 1}`,
      phase: 'review',
      updated_at: new Date(desde.getTime() + (indice + 1) * 500).toISOString(),
    }));

    const supabase = {
      async select(tabela) {
        if (tabela === 'tenants') return [{ id: 'tid-nb', slug: 'nb-bronze' }];
        if (tabela === 'channel_events') return milEventos;
        if (tabela === 'conversation_turn_queue') return milFila;
        return [];
      },
    };
    // n8n NÃO truncado com execução bem mais antiga (10s após desde) não deve puxar ateQuando
    const n8n = {
      async execucoesComErro() {
        return [
          {
            id: 'exec-unica',
            workflowId: 'wf-core',
            stoppedAt: new Date(desde.getTime() + 10 * 1000).toISOString(),
            data: { resultError: { message: 'Falha isolada', node: { name: 'NoA' } } },
          },
        ];
      },
    };

    const { truncado, ateQuando } = await coletarErros({ supabase, n8n, desde });

    assert.equal(truncado, true);
    assert.deepEqual(ateQuando, new Date(desde.getTime() + 1000 * 500));
  });

  test('teto de 50 detalhes do n8n marca truncado e entra no mínimo de ateQuando; 50 exatos não trunca', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    const criarExecucoes = (qtd, passoMs) =>
      Array.from({ length: qtd }, (_, indice) => ({
        id: `exec-${indice + 1}`,
        workflowId: 'wf-core',
        stoppedAt: new Date(desde.getTime() + (indice + 1) * passoMs).toISOString(),
        data:
          indice < 50
            ? { resultError: { message: `Erro ${indice + 1}`, node: { name: 'NoA' } } }
            : null,
      }));

    const supabaseVazio = {
      async select(tabela) {
        if (tabela === 'tenants') return [{ id: 'tid-nb', slug: 'nb-bronze' }];
        return [];
      },
    };

    const exatos50 = await coletarErros({
      supabase: supabaseVazio,
      n8n: { execucoesComErro: async () => criarExecucoes(50, 1000) },
      desde,
    });
    assert.equal(exatos50.truncado, false);
    assert.equal(exatos50.ateQuando, null);

    // 55 execuções do n8n (50ª em +50s) junto com 1000 eventos (1000º em +1000s) -> ateQuando = +50s
    const milEventos = Array.from({ length: 1000 }, (_, indice) => ({
      id: `ev-${indice + 1}`,
      tenant_id: 'tid-nb',
      external_conversation_id: `chat-${indice + 1}`,
      created_at: new Date(desde.getTime() + (indice + 1) * 1000).toISOString(),
      ai_provider: 'services_contingency',
      ai_error: '',
      message_text: 'Oi',
    }));
    const supabaseTruncado = {
      async select(tabela) {
        if (tabela === 'tenants') return [{ id: 'tid-nb', slug: 'nb-bronze' }];
        if (tabela === 'channel_events') return milEventos;
        return [];
      },
    };

    const ambosTruncados = await coletarErros({
      supabase: supabaseTruncado,
      n8n: { execucoesComErro: async () => criarExecucoes(55, 1000) },
      desde,
    });
    assert.equal(ambosTruncados.truncado, true);
    assert.deepEqual(ambosTruncados.ateQuando, new Date(desde.getTime() + 50 * 1000));
  });

  test('n8n com mais de 50 erros em ordem decrescente da API ordena crescente antes de fatiar e recupera o restante depois', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    // Ordem real da API do n8n: do mais novo (exec-55, +55s) para o mais antigo (exec-1, +1s).
    const listaDecrescente = Array.from({ length: 55 }, (_, indice) => {
      const numero = 55 - indice;
      return {
        id: `exec-${numero}`,
        workflowId: 'wf-core',
        stoppedAt: new Date(desde.getTime() + numero * 1000).toISOString(),
      };
    });

    const detalhesBuscados = [];
    const { fetchImpl } = criarFetchSomenteLeitura((url) => {
      if (url.includes('/api/v1/executions?')) {
        if (url.includes('cursor=p2')) {
          return { body: { data: listaDecrescente.slice(30), nextCursor: null } };
        }
        return { body: { data: listaDecrescente.slice(0, 30), nextCursor: 'p2' } };
      }

      const matchDetalhe = url.match(/\/api\/v1\/executions\/([^?]+)\?includeData=true$/);
      if (matchDetalhe) {
        const id = decodeURIComponent(matchDetalhe[1]);
        detalhesBuscados.push(id);
        const origem = listaDecrescente.find((e) => e.id === id);
        return {
          body: {
            ...origem,
            data: {
              resultError: {
                message: `Erro ${id}`,
                node: { name: 'Compositor' },
              },
            },
          },
        };
      }
      return { status: 404, ok: false, body: 'nao encontrado' };
    });

    const n8n = criarClienteN8n({
      baseUrl: 'https://n8n.exemplo.com',
      chave: 'chave-n8n',
      fetchImpl,
    });
    const supabaseVazio = {
      async select(tabela) {
        if (tabela === 'tenants') return [];
        return [];
      },
    };

    const primeiraRodada = await coletarErros({ supabase: supabaseVazio, n8n, desde });

    assert.equal(primeiraRodada.truncado, true);
    // Marca d'água na 50ª execução mais antiga (+50s), não na mais nova (+55s).
    assert.deepEqual(primeiraRodada.ateQuando, new Date(desde.getTime() + 50 * 1000));
    assert.equal(detalhesBuscados.length, 50);
    assert.equal(detalhesBuscados[0], 'exec-1');
    assert.equal(detalhesBuscados[49], 'exec-50');
    assert.ok(!detalhesBuscados.includes('exec-51'));
    assert.ok(!detalhesBuscados.includes('exec-55'));

    const oc1 = primeiraRodada.ocorrencias.find((o) => o.execucaoId === 'exec-1');
    const oc50 = primeiraRodada.ocorrencias.find((o) => o.execucaoId === 'exec-50');
    const oc55 = primeiraRodada.ocorrencias.find((o) => o.execucaoId === 'exec-55');
    assert.equal(oc1.assinatura, 'n8n:wf-core:Compositor:Erro exec-1');
    assert.equal(oc50.assinatura, 'n8n:wf-core:Compositor:Erro exec-50');
    assert.equal(oc55.assinatura, 'n8n:wf-core:desconhecido:erro_sem_mensagem');

    // Segunda rodada a partir de ateQuando (+50s) recupera exec-51..exec-55 com detalhe.
    detalhesBuscados.length = 0;
    const segundaRodada = await coletarErros({
      supabase: supabaseVazio,
      n8n,
      desde: primeiraRodada.ateQuando,
    });

    assert.equal(segundaRodada.truncado, false);
    assert.equal(segundaRodada.ateQuando, null);
    assert.deepEqual(detalhesBuscados, ['exec-51', 'exec-52', 'exec-53', 'exec-54', 'exec-55']);
    assert.equal(segundaRodada.ocorrencias.length, 5);
    assert.equal(
      segundaRodada.ocorrencias.find((o) => o.execucaoId === 'exec-55').assinatura,
      'n8n:wf-core:Compositor:Erro exec-55',
    );
  });

  test('coletarErros calcula ateQuando na 50ª execução mais antiga mesmo com cliente n8n devolvendo lista decrescente', async () => {
    const desde = new Date('2026-12-11T13:00:00.000Z');
    const execucoesDecrescentes = Array.from({ length: 55 }, (_, indice) => {
      const numero = 55 - indice;
      return {
        id: `exec-${numero}`,
        workflowId: 'wf-core',
        stoppedAt: new Date(desde.getTime() + numero * 1000).toISOString(),
        data: null,
      };
    });

    const supabaseVazio = { select: async () => [] };
    const { truncado, ateQuando } = await coletarErros({
      supabase: supabaseVazio,
      n8n: { execucoesComErro: async () => execucoesDecrescentes },
      desde,
    });

    assert.equal(truncado, true);
    assert.deepEqual(ateQuando, new Date(desde.getTime() + 50 * 1000));
    // Garante que a lista recebida do cliente não foi mutada no lugar.
    assert.equal(execucoesDecrescentes[0].id, 'exec-55');
  });
});

describe('agruparPorAssinatura', () => {
  test('agrupa ocorrências, limita exemplos a 3 e calcula a data mais recente', () => {
    const ocorrencias = [
      {
        origem: 'evento',
        tenant: 'nb-bronze',
        assinatura: 'nb-bronze:services_contingency',
        conversa: 'c1',
        quando: new Date('2026-12-11T13:05:00.000Z'),
        detalhe: { id: 1 },
      },
      {
        origem: 'evento',
        tenant: 'nb-bronze',
        assinatura: 'nb-bronze:services_contingency',
        conversa: 'c2',
        quando: new Date('2026-12-11T13:25:00.000Z'),
        detalhe: { id: 2 },
      },
      {
        origem: 'evento',
        tenant: 'nb-bronze',
        assinatura: 'nb-bronze:services_contingency',
        conversa: 'c3',
        quando: new Date('2026-12-11T13:15:00.000Z'),
        detalhe: { id: 3 },
      },
      {
        origem: 'evento',
        tenant: 'nb-bronze',
        assinatura: 'nb-bronze:services_contingency',
        conversa: 'c4',
        quando: new Date('2026-12-11T13:10:00.000Z'),
        detalhe: { id: 4 },
      },
    ];

    const grupos = agruparPorAssinatura(ocorrencias);

    assert.equal(grupos.length, 1);
    assert.equal(grupos[0].tenant, 'nb-bronze');
    assert.equal(grupos[0].assinatura, 'nb-bronze:services_contingency');
    assert.equal(grupos[0].ocorrencias, 4);
    assert.equal(grupos[0].exemplos.length, 3);
    assert.deepEqual(grupos[0].ultimo, new Date('2026-12-11T13:25:00.000Z'));
  });

  test('agrupa ocorrências do n8n preservando tenant null sem colidir com string "null"', () => {
    const ocorrencias = [
      {
        origem: 'n8n',
        tenant: null,
        assinatura: 'n8n:wf-core:Compositor:Falha',
        execucaoId: '1',
        quando: new Date('2026-12-11T13:05:00.000Z'),
        detalhe: { workflowId: 'wf-core' },
      },
      {
        origem: 'n8n',
        tenant: null,
        assinatura: 'n8n:wf-core:Compositor:Falha',
        execucaoId: '2',
        quando: new Date('2026-12-11T13:15:00.000Z'),
        detalhe: { workflowId: 'wf-core' },
      },
      {
        origem: 'evento',
        tenant: 'null',
        assinatura: 'n8n:wf-core:Compositor:Falha',
        quando: new Date('2026-12-11T13:10:00.000Z'),
        detalhe: { id: 3 },
      },
    ];

    const grupos = agruparPorAssinatura(ocorrencias);

    assert.equal(grupos.length, 2);
    const grupoN8n = grupos.find((g) => g.tenant === null);
    const grupoString = grupos.find((g) => g.tenant === 'null');
    assert.ok(grupoN8n);
    assert.ok(grupoString);
    assert.equal(grupoN8n.ocorrencias, 2);
    assert.deepEqual(grupoN8n.ultimo, new Date('2026-12-11T13:15:00.000Z'));
    assert.equal(grupoString.ocorrencias, 1);
  });
});
