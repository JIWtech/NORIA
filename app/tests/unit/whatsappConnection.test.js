// Aba Integrações (02/12/2026): status e QR Code do WhatsApp da empresa, pedidos ao roteador do n8n.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QR_REFRESH_MS,
  STATUS_POLL_MS,
  connectionBadge,
  fetchWhatsAppStatus,
  normalizePairingPhone,
  fetchWhatsAppConnection,
  formatWhatsAppNumber,
  requestWhatsAppDisconnect,
  requestWhatsAppQr,
  whatsappConnectionError,
} from '../../src/services/integrations/whatsappConnection.js';

test('número conectado no formato brasileiro; outros países só com +', () => {
  assert.equal(formatWhatsAppNumber('5521975309095'), '+55 (21) 97530-9095');
  assert.equal(formatWhatsAppNumber('552133334444'), '+55 (21) 3333-4444');
  assert.equal(formatWhatsAppNumber('14155550123'), '+14155550123');
  assert.equal(formatWhatsAppNumber(''), '');
});

test('conexão traz estado, número e nome do perfil', async () => {
  const send = async () => ({ ok: true, state: 'connected', phone: '5521975309095', profile_name: 'Noria Teste' });
  assert.deepEqual(await fetchWhatsAppConnection('joyeria', send), { state: 'connected', phone: '5521975309095', profileName: 'Noria Teste' });
  const semDados = async () => ({ ok: true, state: 'disconnected' });
  assert.deepEqual(await fetchWhatsAppConnection('joyeria', semDados), { state: 'disconnected', phone: '', profileName: '' });
});

test('desconectar chama o comando whatsapp_disconnect e devolve o estado', async () => {
  const calls = [];
  const send = async (command, payload, tenantSlug) => { calls.push([command, payload, tenantSlug]); return { ok: true, state: 'disconnected' }; };
  assert.equal(await requestWhatsAppDisconnect('joyeria', send), 'disconnected');
  assert.deepEqual(calls, [['whatsapp_disconnect', {}, 'joyeria']]);
});

test('erro: só as orientações conhecidas do roteador chegam ao usuário; o resto vira texto genérico', () => {
  for (const message of [
    'Só o dono ou um administrador da empresa pode conectar o WhatsApp.',
    'O WhatsApp desta empresa ainda não está configurado. Fale com o suporte da Noria.',
    'Informe o número do WhatsApp com DDD (ex.: 22 99999-0000).',
    'Não foi possível falar com o WhatsApp agora. Tente de novo em instantes.',
    'O WhatsApp não devolveu o QR Code. Tente de novo em instantes.',
  ]) assert.equal(whatsappConnectionError(new Error(message)), message);
  assert.equal(whatsappConnectionError(new Error('n8n command failed: 500 stack trace...')), 'Não foi possível consultar o WhatsApp. Tente novamente.');
  assert.equal(whatsappConnectionError(new Error('Sessao expirada. Entre novamente para enviar mensagens.')), 'Sua sessão expirou. Entre novamente para continuar.');
});

test('selo de status para os três estados e para estado desconhecido', () => {
  assert.deepEqual(connectionBadge('connected'), { label: 'Conectado', tone: 'success' });
  assert.deepEqual(connectionBadge('connecting'), { label: 'Conectando', tone: 'warning' });
  assert.deepEqual(connectionBadge('disconnected'), { label: 'Desconectado', tone: 'danger' });
  assert.deepEqual(connectionBadge('???'), { label: 'Desconectado', tone: 'danger' });
});

test('número do pareamento: só dígitos, com DDD; curto demais é recusado', () => {
  assert.equal(normalizePairingPhone('(22) 99999-0000'), '22999990000');
  assert.equal(normalizePairingPhone('+55 22 99999-0000'), '5522999990000');
  assert.equal(normalizePairingPhone('1234'), '');
  assert.equal(normalizePairingPhone(''), '');
});

test('intervalos do spec: QR renova a cada 30 s e status a cada 3 s', () => {
  assert.equal(QR_REFRESH_MS, 30000);
  assert.equal(STATUS_POLL_MS, 3000);
});

test('status e QR chamam o roteador com o comando certo e só repassam número válido', async () => {
  const calls = [];
  const send = async (command, payload, tenantSlug) => { calls.push({ command, payload, tenantSlug });
    return command === 'whatsapp_connection_status' ? { ok: true, state: 'disconnected' } : { ok: true, state: 'disconnected', qr_image: 'data:image/png;base64,AAAA', pairing_code: 'WZYEH1YY' }; };
  assert.equal(await fetchWhatsAppStatus('joyeria', send), 'disconnected');
  const qr = await requestWhatsAppQr('joyeria', '', send);
  assert.equal(qr.qrImage, 'data:image/png;base64,AAAA');
  await requestWhatsAppQr('joyeria', '(22) 99999-0000', send);
  assert.deepEqual(calls.map(call => [call.command, call.payload, call.tenantSlug]), [
    ['whatsapp_connection_status', {}, 'joyeria'],
    ['whatsapp_connect_qr', {}, 'joyeria'],
    ['whatsapp_connect_qr', { phone: '22999990000' }, 'joyeria'],
  ]);
});

test('resposta sem QR quando já conectado devolve o estado, sem imagem', async () => {
  const send = async () => ({ ok: true, state: 'connected' });
  assert.deepEqual(await requestWhatsAppQr('joyeria', '', send), { state: 'connected', qrImage: '', pairingCode: '' });
});
