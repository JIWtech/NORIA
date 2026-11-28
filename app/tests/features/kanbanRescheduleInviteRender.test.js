// Renderiza o Kanban de verdade (via Vite): o convite para remarcar depende de settings.appointment_outcome.no_show_flow,
// não do slug do tenant.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

const root = path.join(import.meta.dirname, '../..');
const require = createRequire(import.meta.url);
let React;
let server;
let Kanban;
let cacheDir;

async function setup() {
  if (Kanban) return Kanban;
  const { createServer } = await import('vite');
  cacheDir = await mkdtemp(path.join(tmpdir(), 'noria-kanban-invite-test-'));
  server = await createServer({
    root, configFile: false, appType: 'custom', logLevel: 'error', cacheDir,
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  const mod = await server.ssrLoadModule('/src/features/kanban/components/Kanban.jsx');
  React = require('react');
  Kanban = mod.Kanban;
  return Kanban;
}

test.after(async () => {
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

const NO_SHOW_CARD = {
  id: 'appointment-appt-9', title: 'Cliente Teste', subtitle: 'Corte', channelType: 'whatsapp',
  externalConversationId: '5521900000009@s.whatsapp.net', appointmentId: 'appt-9', appointmentStatus: 'no_show',
  appointmentStartsAt: '2026-11-20T15:00:00.000Z', appointmentContactName: 'Cliente Teste',
  appointmentMetadata: { services: ['Corte'] }, stage: 'Não compareceu', targetColumnId: 'nao_compareceu',
  detachedFromConversation: true,
};

async function render(tenantSlug, outcome) {
  const Kanban = await setup();
  const { renderToStaticMarkup } = require('react-dom/server');
  return renderToStaticMarkup(React.createElement(Kanban, {
    kanbanColumns: [{ id: 'nao_compareceu', name: 'Não compareceu', title: 'Não compareceu', position: 0, automationKey: 'nao_compareceu', cards: [NO_SHOW_CARD] }],
    tenantSlug,
    tenantName: 'Teste',
    tenantSettings: { timezone: 'America/Sao_Paulo', settings: { appointment_outcome_tracking: true, ...(outcome ? { appointment_outcome: outcome } : {}) } },
  }));
}

test('o convite para remarcar aparece com o fluxo reschedule_invite, em qualquer tenant', async () => {
  assert.match(await render('ic_salon', { no_show_flow: 'reschedule_invite' }), /Convidar para remarcar/);
  assert.match(await render('outro_tenant', { no_show_flow: 'reschedule_invite' }), /Convidar para remarcar/);
});

test('sem a opção, ou com a mensagem com Pix, o convite não aparece, nem no Salon', async () => {
  assert.doesNotMatch(await render('ic_salon', null), /Convidar para remarcar/);
  assert.doesNotMatch(await render('ic_salon', { no_show_flow: 'pix_message' }), /Convidar para remarcar/);
});
