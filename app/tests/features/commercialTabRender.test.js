// Renderiza a barra de conversas de verdade (via Vite): a aba "Comerciais" só aparece quando há número comercial.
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
let Sidebar;
let cacheDir;

async function setup() {
  if (Sidebar) return Sidebar;
  const { createServer } = await import('vite');
  cacheDir = await mkdtemp(path.join(tmpdir(), 'noria-sidebar-test-'));
  server = await createServer({
    root, configFile: false, appType: 'custom', logLevel: 'error', cacheDir,
    server: { middlewareMode: true, hmr: false, ws: false },
  });
  const mod = await server.ssrLoadModule('/src/features/conversations/components/ConversationSidebar.jsx');
  React = require('react');
  Sidebar = mod.ConversationSidebar;
  return Sidebar;
}

test.after(async () => {
  await server?.close();
  if (cacheDir) await rm(cacheDir, { recursive: true, force: true });
});

async function render(props) {
  const Component = await setup();
  const { renderToStaticMarkup } = require('react-dom/server');
  const noop = () => {};
  return renderToStaticMarkup(React.createElement(Component, {
    activeTab: 'ativas', agentsList: [], allowedChannels: ['whatsapp'], availableStages: [], channelCounts: { todos: 0 },
    channelFilter: 'todos', closedCount: 0, filteredConversations: [], followUpCount: 0, isSecondaryFilterActive: false,
    kanbanColumns: [], kanbanCardsByConversationKey: new Map(), onCloseSearch: noop, onOpenSearch: noop, onSearchKeyDown: noop,
    onSelectConversation: noop, query: '', ready: true, responsibleFilter: 'todos', searchInputRef: { current: null },
    searchOpen: false, selected: null, setActiveTab: noop, setChannelFilter: noop, setQuery: noop, setResponsibleFilter: noop,
    setShowFilterMenu: noop, setStageFilter: noop, showFilterMenu: false, stageFilter: 'todas', tenantSettings: null,
    tenantSlug: 'noria', unreadCount: 0,
    ...props,
  }));
}

test('a aba Comerciais aparece com número comercial e mostra a contagem', async () => {
  const html = await render({ commercialCount: 2 });
  assert.match(html, /aria-label="Números comerciais, 2"/);
  assert.match(html, />Comerciais</);
});

test('sem número comercial a aba não aparece, salvo se estiver aberta', async () => {
  assert.doesNotMatch(await render({ commercialCount: 0 }), />Comerciais</);
  assert.match(await render({ commercialCount: 0, activeTab: 'comerciais' }), />Comerciais</);
});
