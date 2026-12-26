'use strict';

// Reações, edições/apagamentos e outros eventos de protocolo do WhatsApp não são
// mensagens do cliente nem do atendente: não podem abrir turno da IA, nem virar
// "resposta manual" que trava a conversa (21/10: reação do cliente → revisão).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const workflow = JSON.parse(fs.readFileSync(path.join(root, 'n8n/workflows/NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json'), 'utf8'));
const normalizer = workflow.nodes.find(node => node.name === 'Normalizar Entrada WhatsApp');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const run = new AsyncFunction('$json', '$env', '$vars', normalizer.parameters.jsCode);
// O normalizador resolve o canal no cadastro antes de decidir (falha fechada sem credenciais): simulamos só essa leitura.
const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'service-key' };
const channelRows = [{ external_id: 'wesley-carros', status: 'active', config: {}, tenants: { slug: 'wesley_automoveis', status: 'active' } }];
const context = { helpers: { httpRequest: async () => channelRows } };

const inbound = (message, extra = {}) => ({
  event: 'messages.upsert', instance: 'wesley-carros',
  data: { key: { remoteJid: '5521900000000@s.whatsapp.net', id: 'msg-1', fromMe: false, ...(extra.key || {}) }, message, ...(extra.data || {}) },
});

test('reação do cliente não é processada', async () => {
  const out = await run.call(context, inbound({ reactionMessage: { key: { id: 'x' }, text: '👍' } }, { data: { messageType: 'reactionMessage' } }), env, {});
  assert.equal(out.json.shouldProcess, false);
  assert.equal(out.json.ignoredReason, 'non_conversational_message');
});

test('reação do atendente pelo celular não vira resposta manual', async () => {
  const out = await run.call(context, inbound({ reactionMessage: { key: { id: 'x' }, text: '❤️' } }, { key: { fromMe: true }, data: { messageType: 'reactionMessage' } }), env, {});
  assert.equal(out.json.shouldProcess, false);
});

// secretEncryptedMessage é a edição cifrada: em 45 dias, as 181 recebidas vieram até 20 minutos depois de outra mensagem da
// mesma pessoa. Nos salões, a IA respondia "vou ver com a equipe" a quem só tinha corrigido o texto (Arte Bronze, 25/12).
test('apagamento/edição (protocolMessage e edição cifrada) e voto de enquete não são processados', async () => {
  for (const [type, message] of [['protocolMessage', { protocolMessage: { type: 0 } }], ['pollUpdateMessage', { pollUpdateMessage: {} }],
    ['secretEncryptedMessage', { messageContextInfo: {}, secretEncryptedMessage: { targetMessageKey: { id: 'x' } } }]]) {
    const out = await run.call(context, inbound(message, { data: { messageType: type } }), env, {});
    assert.equal(out.json.shouldProcess, false, type);
  }
});

// associatedChildMessage é a cópia em alta qualidade: em 45 dias, as 12 recebidas vieram logo depois da própria foto ou vídeo.
test('cópia em alta qualidade de uma mídia já recebida não é processada', async () => {
  const out = await run.call(context, inbound({ associatedChildMessage: { message: { imageMessage: {} } } }, { data: { messageType: 'associatedChildMessage' } }), env, {});
  assert.equal(out.json.shouldProcess, false);
});

test('texto, figurinha e mídia continuam sendo processados', async () => {
  for (const [type, message] of [['conversation', { conversation: 'Tem foto?' }], ['stickerMessage', { stickerMessage: {} }], ['imageMessage', { imageMessage: { caption: '' } }]]) {
    const out = await run.call(context, inbound(message, { data: { messageType: type } }), env, {});
    assert.equal(out.json.shouldProcess, true, type);
  }
});
