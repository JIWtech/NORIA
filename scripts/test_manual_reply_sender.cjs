// 07/11/2026: resposta enviada pelo painel chegava ao cliente, mas não aparecia na conversa e o painel mostrava erro.
// Desde 20/10 magia_record_turn_control_event só aceita sender_type 'human' ou 'system'; o roteador gravava 'agent' e a
// função recusava com CONTROL_EVENT_SCOPE_MISMATCH depois do envio. Vale para o arquivo e para o nó publicado na Entrada.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { asN8n } = require('./lib/n8n_http.cjs');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const entrada = JSON.parse(fs.readFileSync(path.join(process.env.NORIA_WORKFLOWS_DIR || path.join(__dirname, '../n8n/workflows'), 'NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json'), 'utf8'));
const routers = [
  ['arquivo', fs.readFileSync(path.join(__dirname, '../n8n/code/command_router.js'), 'utf8')],
  ['nó publicado', entrada.nodes.find(node => node.name === 'Executar Comando1').parameters.jsCode],
].map(([label, code]) => [label, new AsyncFunction('$json', '$env', '$vars', code)]);

const httpError = status => Object.assign(new Error('Request failed with status code ' + status), { response: { status } });

// recordErrors: erro de cada tentativa de gravar o evento, na ordem; depois do último, a gravação funciona.
async function send(router, command, { channel = 'whatsapp', recordErrors = [] } = {}) {
  const recorded = [], inserted = [], failures = [...recordErrors];
  let sends = 0, attempts = 0;
  const save = (list, event) => {
    attempts++;
    const failure = failures.shift();
    if (failure) throw failure;
    list.push(event); return [{ id: 'event' }];
  };
  const httpRequest = async ({ method, url, body }) => {
    const u = new URL(url); const table = u.pathname.split('/').at(-1);
    if (u.hostname === 'evo.test') { sends++; return { key: { id: 'sent-1' } }; }
    if (u.hostname === 'api.telegram.org') { sends++; return { ok: true, result: { message_id: 7 } }; }
    if (table === 'user') return { id: 'owner', email: 'owner@example.test' };
    if (table === 'tenants') return [{ id: 'salon-id', slug: 'salon', status: 'active' }];
    if (table === 'tenant_members') return [{ role: 'owner', status: 'active' }];
    if (table === 'tenant_settings') return [{ settings: { whatsapp_processing_mode: 'conversation_core_v1' } }];
    if (table === 'magia_record_turn_control_event') {
      // Mesma regra da função publicada: só 'human' ou 'system'.
      if (!['human', 'system'].includes(body.p_event.sender_type)) throw Object.assign(httpError(400), { response: { status: 400, data: { message: 'CONTROL_EVENT_SCOPE_MISMATCH' } } });
      return save(recorded, body.p_event);
    }
    if (table === 'channel_events') return save(inserted, body);
    throw Error('Unexpected ' + method + ' ' + url);
  };
  const input = { headers: { authorization: 'Bearer test' }, body: { command, tenant_slug: 'salon', payload: {
    channel_type: channel, external_conversation_id: '5521999990000@s.whatsapp.net', message_text: 'Oi, aqui é da equipe', contact_name: 'Cliente' } } };
  const env = { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'fake', SUPABASE_SERVICE_ROLE_KEY: 'fake', EVOLUTION_API_URL_SALON: 'https://evo.test',
    EVOLUTION_API_KEY_SALON: 'fake', EVOLUTION_INSTANCE_SALON: 'salon', TELEGRAM_BOT_TOKEN_SALON: 'tg' };
  const result = (await router.call({ helpers: { httpRequest: asN8n(httpRequest) } }, input, env, {})).json;
  return { result, recorded, inserted, sends, attempts };
}

for (const [label, router] of routers) {
  test(label + ': resposta manual pelo painel é enviada e gravada como humana', async () => {
    const r = await send(router, 'manual_reply');
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.equal(r.sends, 1);
    assert.equal(r.recorded.length, 1);
    assert.equal(r.recorded[0].sender_type, 'human');
    assert.equal(r.recorded[0].service, 'manual_reply');
    assert.equal(r.recorded[0].handoff, true);
    assert.equal(r.result.event_warning, undefined);
  });

  // 24/12/2026: o painel nunca chamou os comandos de disparo do roteador; quem dispara é o worker do servidor, por lease.
  test(label + ': os comandos antigos de disparo são recusados sem enviar', async () => {
    for (const command of ['broadcast_send', 'broadcast_campaign']) {
      const r = await send(router, command);
      assert.equal(r.result.ok, false, command);
      assert.match(r.result.error, /nao suportado/);
      assert.equal(r.sends + r.attempts, 0, command);
    }
  });

  // 24/12/2026: a mensagem já saiu quando o evento é gravado. O erro fazia o painel dizer "não enviado" e convidar a
  // enviar de novo; e o mesmo evento pausa a IA, então a falha não pode passar calada.
  test(label + ': falha passageira ao gravar repete só a gravação', async () => {
    const r = await send(router, 'manual_reply', { recordErrors: [httpError(503), httpError(503)] });
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.equal(r.sends, 1);
    assert.equal(r.recorded.length, 1);
    assert.equal(r.result.event_warning, undefined);
  });

  test(label + ': se o evento não for gravado, devolve ok e avisa que a mensagem saiu e a pausa da IA não', async () => {
    for (const error of [httpError(503), httpError(404)]) {
      const r = await send(router, 'manual_reply', { recordErrors: Array(9).fill(error) });
      assert.equal(r.result.ok, true, JSON.stringify(r.result));
      assert.equal(r.sends, 1);
      assert.equal(r.attempts, 3);
      assert.equal(r.result.external_message_id, 'sent-1');
      assert.equal(r.result.event_warning, 'EVENT_NOT_RECORDED');
      assert.equal(r.result.ai_pause_recorded, false);
      assert.match(r.result.warning, /mensagem foi enviada/);
      assert.match(r.result.warning, /pausa da IA não foi/);
    }
  });

  test(label + ': resposta perdida de uma gravação que funcionou não vira aviso', async () => {
    const r = await send(router, 'manual_reply', { channel: 'telegram', recordErrors: [httpError(504), httpError(409)] });
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.equal(r.sends, 1);
    assert.equal(r.attempts, 2);
    assert.equal(r.result.event_warning, undefined);
  });
}
