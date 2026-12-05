// Aba Integrações (02/12/2026): o painel consulta o status do WhatsApp da empresa e pede o QR Code da Evolution
// pelo roteador. Só dono/administrador; a chave da Evolution nunca volta ao navegador.
// Rodar: node --test scripts/test_whatsapp_connection_commands.cjs
// Roteador publicado: o painel fala com o nó "Executar Comando1" do roteador do n8n, que o build monta a partir do
// export, não com n8n/code/command_router.js inteiro. Em 03/12/2026 o painel foi ao ar sem esses comandos no nó
// ("command nao suportado"). Para conferir o código gerado, extraia o jsCode do nó para um arquivo e rode com
// NORIA_ROUTER_CODE_FILE=<arquivo> node --test scripts/test_whatsapp_connection_commands.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const routerFile = process.env.NORIA_ROUTER_CODE_FILE || path.join(__dirname, '../n8n/code/command_router.js');
const router = new AsyncFunction('$json', '$env', '$vars', fs.readFileSync(routerFile, 'utf8'));

const QR = 'data:image/png;base64,iVBORw0KGgo=';
const EVO_ENV = { EVOLUTION_API_URL_SALON: 'https://evo.test', EVOLUTION_API_KEY_SALON: 'CHAVE-SECRETA-EVO', EVOLUTION_INSTANCE_SALON: 'salon' };

async function call(command, { role = 'owner', state = 'close', payload = {}, evoEnv = EVO_ENV, evoFails = false, connectResponse, fetchFails = false } = {}) {
  const evo = [];
  const httpRequest = async ({ method, url, headers }) => {
    const u = new URL(url); const table = u.pathname.split('/').at(-1);
    if (u.hostname === 'evo.test') {
      evo.push({ method, path: u.pathname, search: u.search, apikey: headers?.apikey });
      if (evoFails) throw Object.assign(new Error('Request failed with status code 502'), { response: { status: 502 } });
      if (u.pathname.startsWith('/instance/logout/')) return { status: 'SUCCESS', error: false, response: { message: 'Instance logged out' } };
      if (u.pathname === '/instance/fetchInstances') {
        if (fetchFails) throw new Error('Request failed with status code 500');
        return [{ name: 'salon', connectionStatus: 'open', ownerJid: '5522999990000@s.whatsapp.net', profileName: 'Salão Teste', token: 'TOKEN-DA-INSTANCIA' }];
      }
      if (u.pathname.startsWith('/instance/connectionState/')) return { instance: { instanceName: 'salon', state } };
      if (u.pathname.startsWith('/instance/connect/')) return connectResponse || { pairingCode: u.searchParams.get('number') ? 'WZYEH1YY' : null, code: '2@abc', base64: QR, count: 1 };
    }
    if (table === 'user') return { id: 'user-1', email: 'dono@example.test' };
    if (table === 'tenants') return [{ id: 'salon-id', slug: 'salon', status: 'active' }];
    if (table === 'tenant_members') return [{ role, status: 'active' }];
    throw new Error('Unexpected ' + url);
  };
  const input = { headers: { authorization: 'Bearer test' }, body: { command, tenant_slug: 'salon', payload } };
  const env = { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service', ...evoEnv };
  const result = (await router.call({ helpers: { httpRequest } }, input, env, {})).json;
  return { result, evo };
}

test('status traduz o estado da Evolution', async () => {
  for (const [evolution, expected] of [['open', 'connected'], ['connecting', 'connecting'], ['close', 'disconnected']]) {
    const { result, evo } = await call('whatsapp_connection_status', { state: evolution });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.state, expected, evolution);
    // Conectado consulta também o número (fetchInstances); os demais estados, só o status.
    assert.equal(evo.length, evolution === 'open' ? 2 : 1);
    assert.equal(evo[0].path, '/instance/connectionState/salon');
    assert.equal(evo[0].apikey, 'CHAVE-SECRETA-EVO');
  }
});

test('QR com instância desconectada devolve a imagem; com número, também o código de pareamento', async () => {
  const semNumero = await call('whatsapp_connect_qr');
  assert.equal(semNumero.result.ok, true, JSON.stringify(semNumero.result));
  assert.equal(semNumero.result.state, 'disconnected');
  assert.equal(semNumero.result.qr_image, QR);
  assert.equal(semNumero.result.pairing_code, null);
  assert.equal(semNumero.evo.at(-1).path, '/instance/connect/salon');
  assert.equal(semNumero.evo.at(-1).search, '');

  const comNumero = await call('whatsapp_connect_qr', { payload: { phone: '(22) 99999-0000' } });
  assert.equal(comNumero.result.pairing_code, 'WZYEH1YY');
  assert.equal(comNumero.evo.at(-1).search, '?number=5522999990000');
});

test('instância já conectada não gera QR', async () => {
  const { result, evo } = await call('whatsapp_connect_qr', { state: 'open' });
  assert.equal(result.ok, true);
  assert.equal(result.state, 'connected');
  assert.equal(result.qr_image, undefined);
  assert.ok(evo.every(call => !call.path.startsWith('/instance/connect/')));
});

test('só dono ou administrador', async () => {
  for (const role of ['agent', 'operator', 'manager']) {
    const { result, evo } = await call('whatsapp_connect_qr', { role });
    assert.equal(result.ok, false, role);
    assert.equal(evo.length, 0, role);
  }
  assert.equal((await call('whatsapp_connection_status', { role: 'admin', state: 'open' })).result.state, 'connected');
});

test('empresa sem Evolution configurada recebe orientação, sem chamar a Evolution', async () => {
  const { result, evo } = await call('whatsapp_connection_status', { evoEnv: {} });
  assert.equal(result.ok, false);
  assert.match(result.error, /ainda não está configurado/);
  assert.equal(evo.length, 0);
});

test('número de pareamento inválido é recusado antes da Evolution', async () => {
  const { result, evo } = await call('whatsapp_connect_qr', { payload: { phone: '1234' } });
  assert.equal(result.ok, false);
  assert.match(result.error, /número/i);
  assert.equal(evo.length, 0);
});

test('falha da Evolution vira mensagem amigável e nada devolve a chave', async () => {
  const { result } = await call('whatsapp_connect_qr', { evoFails: true });
  assert.equal(result.ok, false);
  assert.match(result.error, /Não foi possível falar com o WhatsApp/);
  for (const command of ['whatsapp_connection_status', 'whatsapp_connect_qr']) {
    const { result: ok } = await call(command);
    assert.doesNotMatch(JSON.stringify(ok), /CHAVE-SECRETA-EVO/);
  }
});

test('desconectar faz o logout da instância conectada e devolve desconectado', async () => {
  const { result, evo } = await call('whatsapp_disconnect', { state: 'open' });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.state, 'disconnected');
  const logout = evo.find(entry => entry.path === '/instance/logout/salon');
  assert.ok(logout, 'chamou o logout');
  assert.equal(logout.method, 'DELETE');
});

test('desconectar instância já desconectada não chama o logout', async () => {
  const { result, evo } = await call('whatsapp_disconnect', { state: 'close' });
  assert.equal(result.ok, true);
  assert.equal(result.state, 'disconnected');
  assert.ok(evo.every(entry => !entry.path.startsWith('/instance/logout/')));
});

test('desconectar: só dono ou administrador, e falha da Evolution vira orientação', async () => {
  for (const role of ['agent', 'operator', 'manager']) {
    const { result, evo } = await call('whatsapp_disconnect', { role, state: 'open' });
    assert.equal(result.ok, false, role);
    assert.equal(evo.length, 0, role);
  }
  const { result } = await call('whatsapp_disconnect', { state: 'open', evoFails: true });
  assert.equal(result.ok, false);
  assert.match(result.error, /Não foi possível falar com o WhatsApp/);
});

test('conectado: devolve o número e o nome do perfil, nunca o token da instância', async () => {
  const { result, evo } = await call('whatsapp_connection_status', { state: 'open' });
  assert.equal(result.phone, '5522999990000');
  assert.equal(result.profile_name, 'Salão Teste');
  assert.equal(evo.find(entry => entry.path === '/instance/fetchInstances').search, '?instanceName=salon');
  assert.doesNotMatch(JSON.stringify(result), /TOKEN-DA-INSTANCIA|CHAVE-SECRETA-EVO/);
  const qr = await call('whatsapp_connect_qr', { state: 'open' });
  assert.equal(qr.result.phone, '5522999990000');
});

test('desconectado não busca número; falha ao buscar o número não derruba o status', async () => {
  const desconectado = await call('whatsapp_connection_status', { state: 'close' });
  assert.equal(desconectado.result.phone, undefined);
  assert.ok(desconectado.evo.every(entry => entry.path !== '/instance/fetchInstances'));
  const semNumero = await call('whatsapp_connection_status', { state: 'open', fetchFails: true });
  assert.equal(semNumero.result.ok, true);
  assert.equal(semNumero.result.state, 'connected');
  assert.equal(semNumero.result.phone, undefined);
});

test('QR sem imagem na resposta da Evolution é tratado como falha', async () => {
  const { result } = await call('whatsapp_connect_qr', { connectResponse: { count: 0 } });
  assert.equal(result.ok, false);
  assert.match(result.error, /QR Code/);
});
