// IA-27: JID @lid sem telefone alternativo não grava dígitos do identificador em contacts.phone.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const code = fs.readFileSync('n8n/code/whatsapp_sync_contact.js', 'utf8');
const run = new AsyncFunction('$json', '$env', code);

async function sync(input) {
  const writes = [];
  const request = async ({ method, url, body }) => {
    const table = new URL(url).pathname.split('/').at(-1);
    if (method === 'GET') return table === 'tenants' ? [{ id: 't1' }] : [];
    writes.push({ method, table, body });
    return [{ id: 'c1' }];
  };
  try { await run.call({ helpers: { httpRequest: request } }, input, { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' }); } catch (error) { /* o mock não cobre todo o fluxo */ }
  return writes;
}
const base = { tenant_slug: 'salon', tenant_id: 't1', contactName: 'Ana', instance: 'inst' };

test('@lid sem telefone não grava o identificador como phone', async () => {
  const writes = await sync({ ...base, remoteJid: '123456789012345@lid' });
  const contactWrites = writes.filter(w => w.table === 'contacts');
  assert.ok(contactWrites.length > 0, 'esperava gravação de contato: ' + JSON.stringify(writes));
  for (const write of contactWrites) assert.ok(!write.body || !write.body.phone, JSON.stringify(write.body));
});

test('nome da própria empresa não é gravado no contato', async () => {
  const jid = { remoteJid: '5511999990000@s.whatsapp.net' };
  const names = async contactName => JSON.stringify(await sync({ ...base, ...jid, tenant_slug: 'clinica_nubia_oficial', contactName }));
  for (const name of ['NB Bronze', 'NB Bronze Núbia']) assert.ok(!(await names(name)).includes(name), name);
  assert.ok((await names('Núbia Souza')).includes('Núbia Souza'));
});

// Banco simulado com os filtros que o nó usa, para provar qual cadastro é aproveitado.
async function syncWithContacts(input, contacts, { conflict } = {}) {
  const calls = [];
  const request = async ({ method, url, body }) => {
    const u = new URL(url), table = u.pathname.split('/').at(-1);
    if (table !== 'contacts') return table === 'tenants' ? [{ id: 't1' }] : [];
    calls.push({ method, id: u.searchParams.get('id'), body });
    if (method === 'GET') return contacts.filter(c => ['external_handle', 'phone'].every(k => {
      const f = u.searchParams.get(k);
      return !f || (f === 'is.null' ? c[k] == null : f === 'eq.' + c[k]);
    }));
    if (method === 'POST') {
      if (conflict) { contacts.push(conflict); throw Object.assign(new Error('duplicate key'), { statusCode: 409 }); }
      contacts.push({ id: 'novo', ...body });
      return [contacts.at(-1)];
    }
    Object.assign(contacts.find(c => 'eq.' + c.id === u.searchParams.get('id')), body);
    return [];
  };
  const out = await run.call({ helpers: { httpRequest: request } }, input, { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' });
  return { out: out.json, calls, contacts };
}
const jid = '5511999990000@s.whatsapp.net';
const imported = () => ({ id: 'importado', tenant_id: 't1', name: 'Cliente Ana Agenda', phone: '5511999990000', external_handle: null, source_channel: 'vcf_import', metadata: { known_client: true } });

test('contato importado sem identificador é aproveitado, sem criar outro', async () => {
  const { out, calls, contacts } = await syncWithContacts({ ...base, remoteJid: jid }, [imported()]);
  assert.equal(contacts.length, 1);
  assert.ok(!calls.some(c => c.method === 'POST'));
  assert.equal(out.contact_id, 'importado');
  assert.equal(contacts[0].external_handle, jid);
  // A IA continua usando o nome do WhatsApp; o da agenda fica guardado.
  assert.equal(contacts[0].name, 'Ana');
  assert.equal(contacts[0].metadata.known_client, true);
  assert.equal(contacts[0].metadata.imported_name, 'Cliente Ana Agenda');
});

test('importado aproveitado numa mensagem da loja não vira o nome usado pela IA', async () => {
  const { contacts } = await syncWithContacts({ ...base, remoteJid: jid, fromMe: true }, [imported()]);
  assert.equal(contacts.length, 1);
  assert.equal(contacts[0].name, null);
  assert.equal(contacts[0].metadata.imported_name, 'Cliente Ana Agenda');
});

test('identificador @lid sem telefone não procura contato importado', async () => {
  const { contacts } = await syncWithContacts({ ...base, remoteJid: '5511999990000@lid' }, [imported()]);
  assert.equal(contacts.length, 2);
});

test('duas primeiras mensagens ao mesmo tempo: quem perde a corrida usa o cadastro que venceu', async () => {
  const conflict = { id: 'vencedor', tenant_id: 't1', name: 'Ana', phone: '5511999990000', external_handle: jid, source_channel: 'whatsapp', metadata: {} };
  const { out, contacts } = await syncWithContacts({ ...base, remoteJid: jid }, [], { conflict });
  assert.equal(contacts.length, 1);
  assert.equal(out.contact_id, 'vencedor');
});

test('contato já cadastrado e sem novidade: uma leitura só e nenhuma gravação', async () => {
  const saved = { id: 'c1', tenant_id: 't1', name: 'Ana', phone: '5511999990000', external_handle: jid, source_channel: 'whatsapp', metadata: {} };
  const { out, calls } = await syncWithContacts({ ...base, remoteJid: jid }, [saved]);
  assert.deepEqual(calls.map(c => c.method), ['GET']);
  assert.equal(out.contact_id, 'c1');
});

test('nome que faltava e foto nova do webhook entram numa gravação só', async () => {
  const saved = { id: 'c1', tenant_id: 't1', name: null, phone: '5511999990000', external_handle: jid, source_channel: 'whatsapp', metadata: {} };
  const { out, calls, contacts } = await syncWithContacts({ ...base, remoteJid: jid, raw_payload: { profilePictureUrl: 'https://cdn.example/a.jpg' } }, [saved]);
  assert.deepEqual(calls.map(c => c.method), ['GET', 'PATCH']);
  assert.equal(contacts[0].name, 'Ana');
  assert.equal(contacts[0].avatar_url, 'https://cdn.example/a.jpg');
  assert.equal(out.avatarUrl, 'https://cdn.example/a.jpg');
});

test('JID normal continua gravando o telefone', async () => {
  const writes = await sync({ ...base, remoteJid: '5511999990000@s.whatsapp.net' });
  assert.ok(writes.some(w => w.table === 'contacts' && w.body && w.body.phone === '5511999990000'), JSON.stringify(writes));
});
