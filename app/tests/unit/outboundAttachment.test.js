import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_OUTBOUND_BYTES,
  resolveOutboundCategory,
  buildOutboundStoragePath,
  validateOutboundAttachment,
  uploadOutboundAttachment,
  buildManualReplyCommands,
} from '../../src/services/media/outboundAttachment.js';

const UUID_RE = /^[0-9a-f-]{36}$/;
const mkFile = (name, type, size = 10) => ({ name, type, size });
const mkAtt = (file, extra = {}) => ({ file, name: file.name, size: file.size, type: file.type, category: 'image', ...extra });

test('categoria sai do MIME e vídeo do picker de fotos vira video', () => {
  assert.equal(resolveOutboundCategory({ type: 'video/mp4', category: 'image' }), 'video');
  assert.equal(resolveOutboundCategory({ type: 'image/png', category: 'image' }), 'image');
  assert.equal(resolveOutboundCategory({ type: 'audio/webm', category: 'audio' }), 'audio');
  assert.equal(resolveOutboundCategory({ type: 'application/pdf', category: 'document' }), 'document');
  assert.equal(resolveOutboundCategory({ type: '', category: 'image' }), 'document');
  assert.equal(resolveOutboundCategory({ type: 'audio/webm;codecs=opus' }), 'audio');
});

test('caminho começa com slug/outbound, sem nome original e com extensão sanitizada', () => {
  const file = mkFile('../../segredo cliente.PDF', 'application/pdf');
  const path = buildOutboundStoragePath('acme', mkAtt(file, { category: 'document' }));
  assert.match(path, /^acme\/outbound\/[0-9a-f-]{36}\.pdf$/);
  assert.ok(!path.includes('segredo'));
  assert.ok(!path.includes('..'));
  const weird = buildOutboundStoragePath('acme', mkAtt(mkFile('x.p/d$f', 'application/octet-stream')));
  assert.match(weird, /^acme\/outbound\/[0-9a-f-]{36}\.[a-z0-9]+$/);
  const odd = buildOutboundStoragePath('acme', mkAtt(mkFile('a.JP-G', 'image/jpeg')));
  assert.match(odd, /\.[a-z0-9]+$/);
});

test('validação: vazio, acima de 10 MiB e canal não WhatsApp', () => {
  assert.equal(MAX_OUTBOUND_BYTES, 10485760);
  assert.match(validateOutboundAttachment(mkAtt(mkFile('a.png', 'image/png', 0)), 'whatsapp'), /vazio/i);
  assert.match(validateOutboundAttachment(mkAtt(mkFile('a.png', 'image/png', MAX_OUTBOUND_BYTES + 1)), 'whatsapp'), /10 MB|10 MiB/);
  assert.equal(validateOutboundAttachment(mkAtt(mkFile('a.png', 'image/png', MAX_OUTBOUND_BYTES)), 'whatsapp'), '');
  assert.equal(validateOutboundAttachment(mkAtt(mkFile('a.png', 'image/png', 5)), 'telegram'), 'Envio de anexo disponível apenas no WhatsApp.');
});

test('upload usa bucket, contentType e upsert false e devolve o contrato', async () => {
  const calls = [];
  const supabase = { storage: { from(bucket) { calls.push({ bucket }); return { async upload(path, file, opts) { calls.push({ path, file, opts }); return { data: { path }, error: null }; } }; } } };
  const file = mkFile('foto.jpg', 'image/jpeg', 123);
  const result = await uploadOutboundAttachment(supabase, 'acme', mkAtt(file));
  assert.equal(calls[0].bucket, 'channel-media');
  assert.deepEqual(calls[1].opts, { contentType: 'image/jpeg', upsert: false });
  assert.equal(calls[1].file, file);
  assert.deepEqual(result, {
    bucket: 'channel-media', storage_path: calls[1].path, file_name: 'foto.jpg', mime_type: 'image/jpeg', size: 123, category: 'image',
  });
  assert.match(result.storage_path, /^acme\/outbound\/[0-9a-f-]{36}\.jpg$/);
});

test('upload sem MIME usa application/octet-stream e propaga erro', async () => {
  let opts;
  const ok = { storage: { from: () => ({ upload: async (p, f, o) => { opts = o; return { error: null }; } }) } };
  const r = await uploadOutboundAttachment(ok, 'acme', mkAtt(mkFile('a.bin', '', 4)));
  assert.equal(opts.contentType, 'application/octet-stream');
  assert.equal(r.category, 'document');
  const bad = { storage: { from: () => ({ upload: async () => ({ error: new Error('falhou') }) }) } };
  await assert.rejects(uploadOutboundAttachment(bad, 'acme', mkAtt(mkFile('a.png', 'image/png'))), /falhou/);
  await assert.rejects(uploadOutboundAttachment(null, 'acme', mkAtt(mkFile('a.png', 'image/png'))));
});

const base = { channel_type: 'whatsapp', external_conversation_id: '55', contact_name: 'Ana', sent_by_user: 'Op' };
const att = { bucket: 'channel-media', storage_path: 'acme/outbound/x.jpg', file_name: 'f.jpg', mime_type: 'image/jpeg', size: 1, category: 'image' };

test('texto puro gera um único comando igual ao atual', () => {
  assert.deepEqual(buildManualReplyCommands({ base, text: 'oi', attachment: null }), [{ ...base, message_text: 'oi' }]);
});

test('imagem com legenda gera um comando com attachment e message_text', () => {
  assert.deepEqual(buildManualReplyCommands({ base, text: 'olha', attachment: att }), [{ ...base, message_text: 'olha', attachment: att }]);
  assert.deepEqual(buildManualReplyCommands({ base, text: '', attachment: att }), [{ ...base, message_text: '', attachment: att }]);
});

test('áudio com texto envia áudio sem legenda e depois o texto', () => {
  const audio = { ...att, category: 'audio', mime_type: 'audio/webm' };
  assert.deepEqual(buildManualReplyCommands({ base, text: 'ouça', attachment: audio }), [
    { ...base, message_text: '', attachment: audio },
    { ...base, message_text: 'ouça' },
  ]);
  assert.equal(buildManualReplyCommands({ base, text: '', attachment: audio }).length, 1);
});

// Contrato com o roteador do n8n (n8n/code/command_router.js): o evento gravado para um anexo do painel
// precisa virar mídia na conversa, com o arquivo lido do Storage pela política de leitura do tenant.
test('evento de anexo gravado pelo roteador vira mídia de saída na conversa', async () => {
  const { normalizeMedia, hasStoredMediaNeedingUrl } = await import('../../src/services/media/mediaNormalization.js');
  const event = {
    id: 'evt-1', direction: 'outbound', external_message_id: 'wamid-1', message_text: '[document]',
    raw_payload: {
      command: 'manual_reply',
      media: { kind: 'document', category: 'document', status: 'stored', verified: true, bucket: 'channel-media',
        storagePath: 'salon/outbound/0b6f.pdf', fileName: 'Orçamento.pdf', mimeType: 'application/pdf', size: 2048,
        caption: '', origin: 'manual_reply' },
    },
  };
  const media = normalizeMedia(event.raw_payload, event);
  assert.equal(media.kind, 'document');
  assert.equal(media.storagePath, 'salon/outbound/0b6f.pdf');
  assert.equal(media.fileName, 'Orçamento.pdf');
  assert.equal(hasStoredMediaNeedingUrl(event), true);
});
