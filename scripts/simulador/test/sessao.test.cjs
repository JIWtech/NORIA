'use strict';
// Sessão de simulação: monta o tenant sobre a cópia sem rede.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { criarSessao, ORIGEM_SUPABASE } = require('../lib/sessao.cjs');

const raiz = path.join(__dirname, '../../..');
const TENANT = '11111111-2222-4333-8444-555555555555';
const copia = () => ({
  contrato: 'noria_simulador_copia_v1', slug: 'joyeria', tenant_id: TENANT, tenant: { id: TENANT, slug: 'joyeria', status: 'active' },
  atualizado_em: '2026-11-28T12:00:00.000Z',
  tabelas: {
    channels: [{ tenant_id: TENANT, type: 'whatsapp', status: 'active', external_id: 'joyeria', config: { instance_name: 'joyeria' } }],
    tenant_settings: [{ tenant_id: TENANT, settings: {} }],
    product_catalog_assets: [{ tenant_id: TENANT, id: 'a1', public_url: 'https://projeto-real.supabase.co/storage/v1/object/public/product-catalog/x.jpg' }],
  },
});

test('fotos do catálogo apontam para o Supabase simulado, só em memória', async () => {
  const original = copia();
  const sessao = criarSessao({ raiz, copia: original, geminiHttp: async () => { throw new Error('sem rede'); } });
  const [asset] = await sessao.banco.get(ORIGEM_SUPABASE + '/rest/v1/product_catalog_assets?tenant_id=eq.' + TENANT);
  assert.equal(asset.public_url, ORIGEM_SUPABASE + '/storage/v1/object/public/product-catalog/x.jpg');
  assert.match(original.tabelas.product_catalog_assets[0].public_url, /projeto-real/, 'a cópia não muda');
});

test('Evolution fica simulada e o resto vai para o cliente do Gemini', async () => {
  const pedidos = [];
  const sessao = criarSessao({ raiz, copia: copia(), geminiHttp: async (method, url) => { pedidos.push(url); return { ok: true }; } });
  assert.equal(sessao.instancia, 'joyeria');
  const turnoDoMotor = sessao.motor({ remoteJid: 'x@s.whatsapp.net' }, { messages: [{ text: 'oi' }] }, { eventos: [] }, ['requireTurnEvolution']);
  assert.equal(typeof turnoDoMotor.requireTurnEvolution, 'function');
  assert.deepEqual(pedidos, []);
});

// Simulador Joyeria (01/12): uma linha nova por turno fazia a leitura da fila (limit=1) devolver o token do 1º turno, e o
// motor parava fotos e aviso com stopped_control_changed a partir do 3º turno. Em produção há uma linha por conversa.
test('a fila do turno tem uma linha por conversa, com o token do turno atual', async () => {
  const sessao = criarSessao({ raiz, copia: copia(), geminiHttp: async () => { throw new Error('sem rede'); } });
  const chat = '5500900000@s.whatsapp.net';
  sessao.novoTurno(chat, ['oi']);
  const { turno } = sessao.novoTurno(chat, ['tem foto?']);
  sessao.novoTurno('5500900001@s.whatsapp.net', ['outra conversa']);
  const linhas = await sessao.banco.get(ORIGEM_SUPABASE + '/rest/v1/conversation_turn_queue?select=phase,token&tenant_id=eq.' + TENANT
    + '&channel_type=eq.whatsapp&chat_id=eq.' + encodeURIComponent(chat) + '&limit=1');
  assert.equal(sessao.banco.tabelas.conversation_turn_queue.filter((linha) => linha.chat_id === chat).length, 1);
  assert.equal(linhas[0].token, turno.token);
});
