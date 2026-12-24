// Botão "Organizar com IA" do Kanban (01/10/2026): o painel pede ao roteador uma ordem sugerida das colunas
// (suggest_kanban_flow_order) e depois aplica a ordem aceita (apply_kanban_flow_order).
// Rodar: node --test scripts/test_kanban_flow_commands.cjs
// O nó "Executar Comando1" é esta fonte inteira (test_build_noria_workflows.cjs confere). Para testar o código no ar,
// extraia o jsCode do nó para um arquivo e rode com NORIA_ROUTER_CODE_FILE=<arquivo>.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const routerFile = process.env.NORIA_ROUTER_CODE_FILE || path.join(__dirname, '../n8n/code/command_router.js');
const router = new AsyncFunction('$json', '$env', '$vars', fs.readFileSync(routerFile, 'utf8'));

const COLUMNS = [
  { id: 'c1', name: 'Agendamentos', automation_key: 'agendamentos', position: 0 },
  { id: 'c2', name: 'Novo contato', automation_key: 'novo_contato', position: 1 },
  { id: 'c3', name: 'Em atendimento', automation_key: 'em_atendimento', position: 2 },
];
const SUGGESTED = ['novo_contato', 'em_atendimento', 'agendamentos'];

async function call(command, { role = 'manager', payload = { boardId: 'board-1' }, geminiKeys = SUGGESTED, extraEnv = {}, settings = {} } = {}) {
  const calls = { gemini: [], models: [], apiKeys: [], reorder: [], columns: [] };
  const httpRequest = async ({ method, url, body, headers }) => {
    const u = new URL(url); const table = u.pathname.split('/').at(-1);
    if (u.hostname === 'generativelanguage.googleapis.com') {
      calls.models.push(u.pathname.match(/models\/(.+):/)[1]);
      calls.gemini.push(body); calls.apiKeys.push(headers['x-goog-api-key']);
      const text = JSON.stringify({ orderedAutomationKeys: geminiKeys, reasoning: 'Fluxo do primeiro contato ao agendamento.' });
      return { candidates: [{ content: { parts: [{ text }] } }] };
    }
    if (table === 'user') return { id: 'user-1', email: 'gestor@example.test' };
    if (table === 'tenants') return [{ id: 'salon-id', slug: 'salon', status: 'active' }];
    if (table === 'tenant_members') return [{ role, status: 'active' }];
    if (table === 'kanban_columns') { calls.columns.push(u.search); return COLUMNS; }
    if (table === 'tenant_settings') return [{ settings: { business_context: 'Salão de beleza', ...settings } }];
    if (table === 'reorder_kanban_columns') { calls.reorder.push({ method, body }); return null; }
    throw new Error('Unexpected ' + url);
  };
  const input = { headers: { authorization: 'Bearer test' }, body: { command, tenant_slug: 'salon', payload } };
  const env = { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', GEMINI_API_KEY: 'gemini', ...extraEnv };
  const result = (await router.call({ helpers: { httpRequest } }, input, env, {})).json;
  return { result, calls };
}

test('sugestão usa a chave do Gemini do cliente, senão a geral', async () => {
  const own = await call('suggest_kanban_flow_order', { extraEnv: { GEMINI_API_KEY_SALON: 'do-salao', GEMINI_API_KEY_OUTRO: 'de-outro' } });
  assert.deepEqual(own.calls.apiKeys, ['do-salao']);
  const shared = await call('suggest_kanban_flow_order', { extraEnv: { GEMINI_API_KEY_OUTRO: 'de-outro' } });
  assert.deepEqual(shared.calls.apiKeys, ['gemini']);
});

test('sugestão usa o modelo configurado no tenant', async () => {
  const { calls } = await call('suggest_kanban_flow_order', { settings: { ai_model: 'gemini-do-tenant' } });
  assert.deepEqual(calls.models, ['gemini-do-tenant']);
});

test('sugestão devolve a ordem proposta pelo Gemini, com as mesmas colunas', async () => {
  const { result, calls } = await call('suggest_kanban_flow_order');
  assert.notEqual(result.ok, false, JSON.stringify(result));
  assert.deepEqual(result.proposal.orderedAutomationKeys, SUGGESTED);
  assert.match(result.proposal.reasoning, /primeiro contato/);
  assert.equal(calls.gemini.length, 1);
  // As colunas lidas são só as do quadro pedido, na empresa do usuário.
  assert.match(calls.columns[0], /tenant_id=eq\.salon-id/);
  assert.match(calls.columns[0], /board_id=eq\.board-1/);
});

test('aplicar grava a nova posição de cada coluna pelo RPC, na empresa do usuário', async () => {
  const { result, calls } = await call('apply_kanban_flow_order', { payload: { boardId: 'board-1', orderedAutomationKeys: SUGGESTED } });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(calls.reorder.length, 1);
  assert.deepEqual(calls.reorder[0].body, {
    p_tenant_id: 'salon-id',
    p_board_id: 'board-1',
    p_positions: SUGGESTED.map((automation_key, position) => ({ automation_key, position })),
  });
});

test('dono, administrador e gestor podem; atendente e operador não, e nada é chamado', async () => {
  for (const role of ['owner', 'admin', 'manager']) {
    const { result } = await call('suggest_kanban_flow_order', { role });
    assert.notEqual(result.ok, false, role + ': ' + JSON.stringify(result));
  }
  for (const role of ['agent', 'operator']) {
    const suggest = await call('suggest_kanban_flow_order', { role });
    assert.equal(suggest.result.ok, false, role);
    assert.equal(suggest.calls.gemini.length, 0, role);
    const apply = await call('apply_kanban_flow_order', { role, payload: { boardId: 'board-1', orderedAutomationKeys: SUGGESTED } });
    assert.equal(apply.result.ok, false, role);
    assert.equal(apply.calls.reorder.length, 0, role);
  }
});

test('proposta que perde, repete ou inventa coluna é recusada', async () => {
  for (const geminiKeys of [['novo_contato', 'em_atendimento'], ['novo_contato', 'novo_contato', 'agendamentos'], ['novo_contato', 'em_atendimento', 'coluna_nova']]) {
    const { result } = await call('suggest_kanban_flow_order', { geminiKeys });
    assert.equal(result.ok, false, JSON.stringify(geminiKeys));
    assert.match(result.error, /colunas invalidas/);
  }
});

test('ordem inválida não chega ao banco', async () => {
  const { result, calls } = await call('apply_kanban_flow_order', { payload: { boardId: 'board-1', orderedAutomationKeys: ['novo_contato'] } });
  assert.equal(result.ok, false);
  assert.match(result.error, /Ordem de colunas invalida/);
  assert.equal(calls.reorder.length, 0);
});

test('os demais comandos continuam aceitando atendente e operador', async () => {
  // A checagem de papel do Kanban não pode restringir o envio manual: o atendente passa da checagem de membro e o
  // comando só para depois, na validação do próprio envio (aqui, pela falta do canal).
  for (const role of ['agent', 'operator']) {
    const { result } = await call('manual_reply', { role, payload: {} });
    assert.equal(result.ok, false);
    assert.match(result.error, /payload\.channel_type obrigatorio/, role);
  }
});
