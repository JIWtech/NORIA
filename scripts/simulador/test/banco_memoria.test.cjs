'use strict';
// Supabase em memória do simulador: leituras filtradas, gravação só em memória, RPCs e edições bloqueadas.
const test = require('node:test');
const assert = require('node:assert/strict');
const { criarBancoMemoria, filtrarLinhas } = require('../lib/banco_memoria.cjs');

const ORIGEM = 'https://simulador.supabase.co';
const linhas = [
  { id: 'a', tenant_id: 't1', status: 'pending', due_at: '2026-11-28T10:00:00Z', n: 3 },
  { id: 'b', tenant_id: 't1', status: 'sent', due_at: '2026-11-28T12:00:00Z', n: 1 },
  { id: 'c', tenant_id: 't2', status: 'pending', due_at: null, n: 2 },
];

test('filtra como o PostgREST nos operadores que o motor usa', () => {
  const ids = (consulta) => filtrarLinhas(linhas, ORIGEM + '/rest/v1/x?' + consulta).map((l) => l.id);
  assert.deepEqual(ids('tenant_id=eq.t1'), ['a', 'b']);
  assert.deepEqual(ids('status=neq.sent'), ['a', 'c']);
  assert.deepEqual(ids('status=in.(pending,failed)'), ['a', 'c']);
  assert.deepEqual(ids('due_at=gte.2026-11-28T11:00:00Z'), ['b']);
  assert.deepEqual(ids('due_at=lt.2026-11-28T11:00:00Z'), ['a']);
  assert.deepEqual(ids('due_at=is.null'), ['c']);
  assert.deepEqual(ids('n=gt.1&order=n.desc'), ['a', 'c']);
  assert.deepEqual(ids('order=n.asc&limit=2'), ['b', 'c']);
  assert.deepEqual(ids('tenant_id=eq.t1&select=id,status'), ['a', 'b'], 'select não filtra');
});

test('or e and combinam condições como o PostgREST (verificação de controle humano do varejo)', () => {
  const eventos = [
    { id: 'ia', service: 'retail_pipeline', sender_type: 'assistant', created_at: '2026-11-28T10:01:00Z' },
    { id: 'atribuida', service: 'conversation_assigned', sender_type: 'system', created_at: '2026-11-28T10:02:00Z' },
    { id: 'humano', service: 'manual_reply', sender_type: 'human', created_at: '2026-11-28T10:03:00Z' },
    { id: 'antigo', service: 'conversation_assigned', sender_type: 'system', created_at: '2026-11-28T09:00:00Z' },
  ];
  const ids = (consulta) => filtrarLinhas(eventos, ORIGEM + '/rest/v1/channel_events?' + consulta).map((l) => l.id);
  assert.deepEqual(ids('created_at=gt.2026-11-28T10:00:00Z&or=(service.eq.conversation_assigned,sender_type.eq.human)'), ['atribuida', 'humano']);
  assert.deepEqual(ids('or=(service.in.(manual_reply,retail_pipeline),id.eq.antigo)'), ['ia', 'humano', 'antigo']);
  assert.deepEqual(ids('and=(service.eq.conversation_assigned,created_at.lt.2026-11-28T10:00:00Z)'), ['antigo']);
  assert.deepEqual(ids('or=(sender_type.eq.human,and(service.eq.conversation_assigned,created_at.gt.2026-11-28T10:00:00Z))'), ['atribuida', 'humano']);
});

test('grava eventos só em memória e devolve como o PostgREST', async () => {
  const banco = criarBancoMemoria({ origem: ORIGEM });
  const [salvo] = await banco.post('/rest/v1/channel_events', { tenant_id: 't1', message_text: 'oi' });
  assert.ok(salvo.id && salvo.created_at);
  assert.deepEqual((await banco.get('/rest/v1/channel_events?tenant_id=eq.t1')).map((e) => e.message_text), ['oi']);
});

test('RPC e edição sem tratamento são bloqueadas e registradas', async () => {
  const banco = criarBancoMemoria({ origem: ORIGEM });
  await assert.rejects(banco.post('/rest/v1/rpc/magia_reserve_slot', {}), /SIM_RPC_BLOQUEADA:magia_reserve_slot/);
  await assert.rejects(banco.patch('/rest/v1/appointments?id=eq.1', {}), /SIM_ESCRITA_BLOQUEADA:appointments/);
  await assert.rejects(banco.post('/rest/v1/appointments', {}), /SIM_ESCRITA_BLOQUEADA:appointments/);
  assert.deepEqual(banco.bloqueadas(), ['rpc magia_reserve_slot', 'PATCH appointments', 'POST appointments']);
});

test('adaptador pode tratar uma RPC e liberar gravação de outra tabela, sempre em memória', async () => {
  const banco = criarBancoMemoria({ origem: ORIGEM, gravaveis: ['appointments'],
    rpcs: { magia_queue_commit: async (corpo) => ({ committed: true, recebido: corpo.p_token }) } });
  assert.deepEqual(await banco.post('/rest/v1/rpc/magia_queue_commit', { p_token: 'x' }), { committed: true, recebido: 'x' });
  await banco.post('/rest/v1/appointments', { id: 'ap1', status: 'pending' });
  const atualizados = await banco.patch('/rest/v1/appointments?id=eq.ap1', { status: 'confirmed' });
  assert.equal(atualizados[0].status, 'confirmed');
  assert.deepEqual(banco.bloqueadas(), []);
});

test('leitura de configuração vai para a fonte do tenant, o resto para a memória', async () => {
  const pedidas = [];
  const banco = criarBancoMemoria({ origem: ORIGEM,
    fonte: { atende: (tabela) => tabela === 'tenant_settings', ler: async (endpoint) => { pedidas.push(endpoint); return [{ settings: {} }]; } } });
  assert.deepEqual(await banco.get('/rest/v1/tenant_settings?tenant_id=eq.t1'), [{ settings: {} }]);
  assert.deepEqual(await banco.get('/rest/v1/channel_events?tenant_id=eq.t1'), []);
  assert.equal(pedidas.length, 1);
});

test('recusa endereço fora do Supabase simulado', async () => {
  const banco = criarBancoMemoria({ origem: ORIGEM });
  await assert.rejects(banco.get('https://outro.supabase.co/rest/v1/channel_events'), /SIM_HOST_NAO_PERMITIDO/);
  await assert.rejects(banco.get('/storage/v1/object/x'), /SIM_CAMINHO_NAO_PERMITIDO/);
});
