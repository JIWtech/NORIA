// Renderiza a aba Integrações de verdade (via Vite) e confere o menu e o cartão do WhatsApp.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const root = path.join(import.meta.dirname, '../..');
const require = createRequire(import.meta.url);
let server, cacheDir, mod;

async function setup() {
  if (mod) return mod;
  const { createServer } = await import('vite');
  cacheDir = await mkdtemp(path.join(tmpdir(), 'noria-integracoes-test-'));
  server = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'error', cacheDir,
    server: { middlewareMode: true, hmr: false, ws: false } });
  mod = await server.ssrLoadModule('/src/features/integrations/components/WhatsAppConnectionCard.jsx');
  return mod;
}

test.after(async () => {
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

function render(props) {
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');
  return renderToStaticMarkup(React.createElement(mod.WhatsAppConnectionCard, { tenantSlug: 'joyeria', send: async () => ({ ok: true, state: 'disconnected' }), ...props }));
}

// Decisão do dono (02/12): a conexão do WhatsApp fica dentro de Configurações, sem aba própria no menu.
test('cartão do WhatsApp fica em Configurações e não há aba Integrações no menu', () => {
  const app = fs.readFileSync(path.join(root, 'src/app/App.jsx'), 'utf8');
  const ids = [...app.matchAll(/\{ id: '([a-z]+)', label: '([^']+)'/g)].map(match => match[1]);
  assert.ok(!ids.includes('integracoes'), 'sem aba integracoes no menu');
  assert.doesNotMatch(app, /active === 'integracoes'/);
  const settings = fs.readFileSync(path.join(root, 'src/features/settings/components/SettingsPage.jsx'), 'utf8');
  assert.match(settings, /<WhatsAppConnectionCard[\s\S]*tenantSlug=\{tenantSlug\}[\s\S]*send=\{requestWhatsAppConnection\}/);
});

test('cartão desconectado oferece "Conectar ao WhatsApp"; conectado mostra o selo verde', async () => {
  await setup();
  const desconectado = render({ initialState: 'disconnected' });
  assert.match(desconectado, /WhatsApp/);
  assert.match(desconectado, /Desconectado/);
  assert.match(desconectado, /Conectar ao WhatsApp/);
  const conectado = render({ initialState: 'connected' });
  assert.match(conectado, /Conectado/);
  assert.match(conectado, /tone-success/);
  assert.doesNotMatch(conectado, /Conectar ao WhatsApp/);
  assert.match(conectado, /Desconectar/);
  const comNumero = render({ initialState: 'connected', initialPhone: '5521975309095', initialProfileName: 'Noria Teste' });
  assert.match(comNumero, /\+55 \(21\) 97530-9095/);
  assert.match(comNumero, /Noria Teste/);
  assert.doesNotMatch(desconectado, />\s*(?:<[^>]+>\s*)*Desconectar\s*</, 'desconectado não oferece Desconectar');
});
