// IA-19: ACKs de messages.update, JIDs @lid e classificação de telefone fixo no normalizador de entrada.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { asN8n, HttpFailure } = require('./lib/n8n_http.cjs');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const code = fs.readFileSync('n8n/sources/whatsapp_normalize_entry.js', 'utf8');
const run = new AsyncFunction('$json', '$env', code);

const channelRows = [{ external_id: 'inst-a', status: 'active', config: {}, tenants: { slug: 'tenant_a', status: 'active' } }];
async function normalize(body) {
  const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' };
  const context = { helpers: { httpRequest: async () => channelRows } };
  return (await run.call(context, { body }, env)).json;
}
const base = (key, extra = {}) => ({ event: 'messages.upsert', instance: 'inst-a', data: { key, pushName: 'Ana', ...extra } });

test('resolve só a instância recebida, sem baixar o cadastro de todos os tenants', async () => {
  const calls = [];
  const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' };
  const context = { helpers: { httpRequest: async options => { calls.push(options); return channelRows; } } };
  const { json } = await run.call(context, { body: base({ remoteJid: '5511999990000@s.whatsapp.net', id: 'R1' }, { message: { conversation: 'oi' } }) }, env);
  assert.equal(json.tenant_slug, 'tenant_a');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'https://db.test/rest/v1/rpc/magia_resolve_whatsapp_channel');
  assert.deepEqual(calls[0].body, { p_instance: 'inst-a' });
});

// Sem a segunda tentativa, a mensagem do cliente se perde antes de chegar à fila.
test('banco fora do ar por um instante: a entrada tenta de novo; recusa definitiva não insiste', async () => {
  const receive = async failures => {
    let calls = 0;
    const httpRequest = asN8n(async () => { calls += 1; return failures.length ? new HttpFailure(failures.shift()) : channelRows; });
    const body = base({ remoteJid: '5511999990000@s.whatsapp.net', id: 'Q1' }, { message: { conversation: 'oi' } });
    const outcome = await run.call({ helpers: { httpRequest } }, { body }, { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' })
      .then(({ json }) => json.tenant_slug, error => error.message);
    return [outcome, calls];
  };
  for (const status of [503, 429]) assert.deepEqual(await receive([status]), ['tenant_a', 2], String(status));
  assert.deepEqual(await receive([401]), ['NORIA_CHANNEL_RESOLUTION_UNAVAILABLE', 1]);
  assert.deepEqual(await receive([503, 503]), ['NORIA_CHANNEL_RESOLUTION_UNAVAILABLE', 2]);
});

// 24/12/2026: a conta da NB Bronze manda "NB Bronze Núbia" como nome, e ele virava o nome da cliente.
test('nome da própria empresa não vira nome do contato', async () => {
  const contactName = async (slug, pushName) => {
    const rows = [{ ...channelRows[0], tenants: { slug, status: 'active' } }];
    const body = { ...base({ remoteJid: '5511999990000@s.whatsapp.net', id: 'N1' }, { message: { conversation: 'oi' } }) };
    body.data.pushName = pushName;
    const context = { helpers: { httpRequest: async () => rows } };
    return (await run.call(context, { body }, { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' })).json.contactName;
  };
  for (const name of ['NB Bronze', 'nb bronze núbia', 'NB Bronze Nubia', 'Clínica Núbia']) {
    assert.notEqual(await contactName('clinica_nubia_oficial', name), name, name);
  }
  assert.equal(await contactName('clinica_nubia_oficial', 'Núbia Souza'), 'Núbia Souza');
  assert.equal(await contactName('tenant_a', 'NB Bronze'), 'NB Bronze');
});

test('ACK de messages.update sem mensagem não abre turno', async () => {
  const out = await normalize({ event: 'messages.update', instance: 'inst-a', data: { key: { remoteJid: '5511999990000@s.whatsapp.net', id: 'ABC', fromMe: false }, status: 'READ' } });
  assert.equal(out.shouldProcess, false);
  assert.equal(out.ignoredReason, 'status_update_without_message');
});

test('messages.update com conteúdo de mensagem continua sendo processado', async () => {
  const out = await normalize({ event: 'messages.update', instance: 'inst-a', data: { key: { remoteJid: '5511999990000@s.whatsapp.net', id: 'ABC' }, message: { conversation: 'oi' } } });
  assert.equal(out.shouldProcess, true);
  assert.equal(out.messageText, 'oi');
});

// Produção, 45 dias: 7 fotos e PDFs em conversa temporária viraram "[ephemeral]"; os motores só reconhecem o tipo real.
test('mídia dentro de invólucro (temporária, visualização única, documento) chega com o tipo real', async () => {
  const read = (messageType, message) => normalize(base({ remoteJid: '5511999990000@s.whatsapp.net', id: 'E1' }, { messageType, message }));
  for (const [wrapper, inner, kind] of [['ephemeralMessage', 'imageMessage', 'image'], ['ephemeralMessage', 'documentMessage', 'document'],
    ['ephemeralMessage', 'audioMessage', 'audio'], ['viewOnceMessageV2', 'imageMessage', 'image'], ['documentWithCaptionMessage', 'documentMessage', 'document']]) {
    const out = await read(wrapper, { messageContextInfo: {}, [wrapper]: { message: { messageContextInfo: {}, [inner]: {} } } });
    assert.deepEqual([out.shouldProcess, out.messageText, out.contentType], [true, '[' + kind + ']', kind], wrapper + '/' + inner);
  }
  // Sem conteúdo dentro, continua valendo o nome do invólucro.
  assert.equal((await read('viewOnceMessage', { viewOnceMessage: {} })).messageText, '[viewonce]');
});

test('JID @lid usa remoteJidAlt quando disponível', async () => {
  const out = await normalize(base({ remoteJid: '123456789012345@lid', remoteJidAlt: '5511999990000@s.whatsapp.net', id: 'M1' }, { message: { conversation: 'oi' } }));
  assert.equal(out.remoteJid, '5511999990000@s.whatsapp.net');
  assert.equal(out.phone, '5511999990000');
});

test('JID @lid sem alternativo não é classificado como telefone fixo', async () => {
  // 12 dígitos começando com 55 e quinto dígito "3" pareceriam fixo; em @lid o número não é telefone.
  const out = await normalize(base({ remoteJid: '551133334444@lid', id: 'M2' }, { message: { conversation: 'oi' } }));
  assert.equal(out.contact_category, 'customer');
  const fixo = await normalize(base({ remoteJid: '551133334444@s.whatsapp.net', id: 'M3' }, { message: { conversation: 'oi' } }));
  assert.equal(fixo.contact_category, 'commercial');
});
