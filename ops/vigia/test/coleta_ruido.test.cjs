'use strict';

// Erros que o próprio sistema já resolve não viram caso: o turno que a fila vai tentar de novo
// (se as tentativas acabarem, ele cai em revisão e aparece pela fila) e a conversa que um atendente
// assumiu (o banco recusa a IA com HTTP 400 em magia_turn_suppression_status, e ela fica calada).

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

const { coletarErros } = require('../lib/coleta.cjs');

const DESDE = new Date('2026-12-18T10:00:00.000Z');

function coletarCom(eventos) {
  const consultas = [];
  const supabase = {
    select: async (tabela, query) => {
      consultas.push({ tabela, query });
      if (tabela === 'tenants') return [{ id: 'tid-salon', slug: 'ic_salon' }];
      if (tabela === 'channel_events') return eventos;
      return [];
    },
  };
  const n8n = { execucoesComErro: async () => [] };
  return coletarErros({ supabase, n8n, desde: DESDE }).then((r) => ({ ...r, consultas }));
}

function coletarComN8n(execucoes) {
  const supabase = { select: async () => [] };
  return coletarErros({ supabase, n8n: { execucoesComErro: async () => execucoes }, desde: DESDE });
}

function execN8n(id, workflowId, mensagem) {
  return {
    id, workflowId, stoppedAt: '2026-12-18T11:56:00.000Z',
    data: { resultError: { message: mensagem, node: { name: 'HTTP' } } },
  };
}

function evento(extra) {
  return {
    id: 'ev-' + Math.random().toString(36).slice(2),
    tenant_id: 'tid-salon',
    external_conversation_id: '5511999990000@s.whatsapp.net',
    created_at: '2026-12-18T11:37:24.000Z',
    ai_provider: 'core_error',
    message_text: '',
    ...extra,
  };
}

describe('coleta ignora erros que o sistema já resolve sozinho', () => {
  test('pede à base se o turno foi reagendado e qual rota falhou', async () => {
    const { consultas } = await coletarCom([]);
    const query = decodeURIComponent(consultas.find((c) => c.tabela === 'channel_events').query);
    assert.ok(query.includes('retry_queued:raw_payload->>retry_queued'));
    assert.ok(query.includes('rota_falha:raw_payload->http_failure->>route'));
  });

  test('timeout do Gemini com nova tentativa agendada não vira caso', async () => {
    const { ocorrencias } = await coletarCom([
      evento({ ai_error: 'GEMINI_NETWORK_OR_TIMEOUT', retry_queued: 'true' }),
    ]);
    assert.deepEqual(ocorrencias, []);
  });

  test('o mesmo timeout sem nova tentativa continua virando caso', async () => {
    const { ocorrencias } = await coletarCom([
      evento({ ai_error: 'GEMINI_NETWORK_OR_TIMEOUT', retry_queued: 'false' }),
    ]);
    assert.equal(ocorrencias.length, 1);
    assert.equal(ocorrencias[0].assinatura, 'ic_salon:GEMINI_NETWORK_OR_TIMEOUT');
  });

  test('atendente assumiu a conversa (400 na checagem de supressão) não vira caso', async () => {
    const { ocorrencias } = await coletarCom([
      evento({
        ai_error: 'Request failed with status code 400', retry_queued: 'false',
        rota_falha: '/rest/v1/rpc/magia_turn_suppression_status',
      }),
    ]);
    assert.deepEqual(ocorrencias, []);
  });

  test('tropeço de rede isolado no n8n (DNS, conexão) não vira caso', async () => {
    const execucoes = [
      execN8n('e1', 'wf-seguimento', 'The DNS server returned an error, perhaps the server is offline'),
      execN8n('e2', 'wf-fila', 'getaddrinfo EAI_AGAIN gfw.supabase.co'),
    ];
    const { ocorrencias } = await coletarComN8n(execucoes);
    assert.deepEqual(ocorrencias, []);
  });

  test('três ou mais falhas de rede na rodada viram um caso só de rede instável', async () => {
    const execucoes = [
      execN8n('e1', 'wf-seguimento', 'The DNS server returned an error, perhaps the server is offline'),
      execN8n('e2', 'wf-fila', 'connect ETIMEDOUT 10.0.0.1:443'),
      execN8n('e3', 'wf-core', 'The connection to the server was closed unexpectedly, perhaps it is offline'),
    ];
    const { ocorrencias } = await coletarComN8n(execucoes);
    assert.equal(ocorrencias.length, 3);
    assert.deepEqual([...new Set(ocorrencias.map((o) => o.assinatura))], ['n8n:rede_instavel']);
  });

  test('erro de código no n8n continua virando caso pelo workflow', async () => {
    const { ocorrencias } = await coletarComN8n([execN8n('e1', 'wf-core', "Cannot read properties of undefined (reading 'id')")]);
    assert.equal(ocorrencias.length, 1);
    assert.match(ocorrencias[0].assinatura, /^n8n:wf-core:/);
  });

  test('500 na checagem de supressão e 400 em outra rota continuam virando caso', async () => {
    const { ocorrencias } = await coletarCom([
      evento({
        ai_error: 'Request failed with status code 500', retry_queued: 'false',
        rota_falha: '/rest/v1/rpc/magia_turn_suppression_status',
      }),
      evento({
        ai_error: 'Request failed with status code 400', retry_queued: 'false',
        rota_falha: '/rest/v1/rpc/magia_finish_turn',
      }),
    ]);
    assert.equal(ocorrencias.length, 2);
  });
});
