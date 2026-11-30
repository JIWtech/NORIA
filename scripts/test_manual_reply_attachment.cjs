// Anexo no manual_reply (WhatsApp/Evolution): o painel envia o arquivo ao Storage (channel-media) e o roteador gera a URL
// assinada, envia pela Evolution e grava o evento com raw_payload.media. Vale para o arquivo e, quando o export existe,
// para o nó publicado "Executar Comando1" (os exports ficam fora do git).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const exportPath = path.join(__dirname, '../n8n/workflows/NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json');
const sources = [['arquivo', fs.readFileSync(path.join(__dirname, '../n8n/code/command_router.js'), 'utf8')]];
if (fs.existsSync(exportPath)) sources.push(['nó publicado', JSON.parse(fs.readFileSync(exportPath, 'utf8')).nodes.find(n => n.name === 'Executar Comando1').parameters.jsCode]);
const routers = sources.map(([label, code]) => [label, new AsyncFunction('$json', '$env', '$vars', code)]);

const SIGNED = '/object/sign/channel-media/salon/outbound/abc.pdf?token=SEGREDO123';
const attachment = (over = {}) => ({ bucket: 'channel-media', storage_path: 'salon/outbound/abc-1.pdf', file_name: 'Orçamento.pdf',
  mime_type: 'application/pdf', size: 12345, category: 'document', ...over });

async function send(router, { command = 'manual_reply', channel = 'whatsapp', att, text = '', signFails = false, signResponse } = {}) {
  const evo = [], signs = [], inserted = [], recorded = [];
  const httpRequest = async ({ method, url, body, headers }) => {
    const u = new URL(url); const table = u.pathname.split('/').at(-1);
    if (u.hostname === 'evo.test') { evo.push({ url, body }); return { key: { id: 'sent-1' }, echo: body.media || '' }; }
    if (u.pathname.startsWith('/storage/v1/object/sign/')) {
      signs.push({ method, url, body, headers });
      if (signFails) throw new Error('Request failed with status code 404');
      return signResponse !== undefined ? signResponse : { signedURL: SIGNED };
    }
    if (u.hostname === 'api.telegram.org') { evo.push({ url, body }); return { ok: true, result: { message_id: 7 } }; }
    if (table === 'user') return { id: 'owner', email: 'owner@example.test' };
    if (table === 'tenants') return [{ id: 'salon-id', slug: 'salon', status: 'active' }];
    if (table === 'tenant_members') return [{ role: 'owner', status: 'active' }];
    if (table === 'tenant_settings') return [{ settings: { whatsapp_processing_mode: 'conversation_core_v1' } }];
    if (table === 'magia_record_turn_control_event') { recorded.push(body.p_event); return [{ id: 'event' }]; }
    if (table === 'channel_events') { inserted.push(body); return [{ id: 'event' }]; }
    throw Error('Unexpected ' + method + ' ' + url);
  };
  const payload = { channel_type: channel, external_conversation_id: '5521999990000@s.whatsapp.net', message_text: text, contact_name: 'Cliente' };
  if (att) payload.attachment = att;
  const input = { headers: { authorization: 'Bearer test' }, body: { command, tenant_slug: 'salon', payload } };
  const env = { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'fake', SUPABASE_SERVICE_ROLE_KEY: 'fake', EVOLUTION_API_URL_SALON: 'https://evo.test',
    EVOLUTION_API_KEY_SALON: 'fake', EVOLUTION_INSTANCE_SALON: 'salon', TELEGRAM_BOT_TOKEN_SALON: 'tg' };
  const result = (await router.call({ helpers: { httpRequest } }, input, env, {})).json;
  return { result, evo, signs, event: recorded[0] || inserted[0], all: JSON.stringify({ recorded, inserted }) };
}

for (const [label, router] of routers) {
  test(label + ': imagem vai por sendMedia com URL assinada, fileName e legenda', async () => {
    const att = attachment({ storage_path: 'salon/outbound/foto.jpg', file_name: 'foto.jpg', mime_type: 'image/jpeg', category: 'image' });
    const r = await send(router, { att, text: 'Segue a foto' });
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.equal(r.signs.length, 1);
    assert.equal(r.signs[0].method, 'POST');
    assert.equal(r.signs[0].url, 'https://db.test/storage/v1/object/sign/channel-media/salon/outbound/foto.jpg');
    assert.deepEqual(r.signs[0].body, { expiresIn: 900 });
    assert.equal(r.signs[0].headers.Authorization, 'Bearer fake');
    assert.equal(r.evo.length, 1);
    assert.equal(r.evo[0].url, 'https://evo.test/message/sendMedia/salon');
    assert.deepEqual(r.evo[0].body, { number: '5521999990000', mediatype: 'image', mimetype: 'image/jpeg', caption: 'Segue a foto',
      media: 'https://db.test/storage/v1' + SIGNED, fileName: 'foto.jpg' });
    assert.equal(r.event.message_text, 'Segue a foto');
    assert.equal(r.event.external_message_id, 'sent-1');
    assert.deepEqual(r.event.raw_payload.media, { kind: 'image', category: 'image', status: 'stored', verified: true, bucket: 'channel-media',
      storagePath: 'salon/outbound/foto.jpg', fileName: 'foto.jpg', mimeType: 'image/jpeg', size: 12345, caption: 'Segue a foto', origin: 'manual_reply' });
    assert.equal(r.event.raw_payload.command, 'manual_reply');
  });

  test(label + ': documento sem legenda grava [document]', async () => {
    const r = await send(router, { att: attachment() });
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.equal(r.evo[0].url, 'https://evo.test/message/sendMedia/salon');
    assert.equal(r.evo[0].body.mediatype, 'document');
    assert.equal(r.evo[0].body.caption, '');
    assert.equal(r.event.message_text, '[document]');
    assert.equal(r.event.raw_payload.media.caption, '');
  });

  test(label + ': áudio usa sendWhatsAppAudio e ignora a legenda no envio', async () => {
    const att = attachment({ storage_path: 'salon/outbound/voz.webm', file_name: 'voz.webm', mime_type: 'audio/webm;codecs=opus', category: 'audio' });
    const r = await send(router, { att, text: 'legenda' });
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.equal(r.evo[0].url, 'https://evo.test/message/sendWhatsAppAudio/salon');
    assert.deepEqual(r.evo[0].body, { number: '5521999990000', audio: 'https://db.test/storage/v1' + SIGNED });
    assert.equal(r.event.raw_payload.media.category, 'audio');
  });

  test(label + ': aceita signedUrl em minúsculas', async () => {
    const r = await send(router, { att: attachment(), signResponse: { signedUrl: SIGNED } });
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.equal(r.evo[0].body.media, 'https://db.test/storage/v1' + SIGNED);
  });

  test(label + ': URL assinada não é gravada no evento', async () => {
    const r = await send(router, { att: attachment(), text: 'oi' });
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.ok(!r.all.includes('SEGREDO123'), 'token da URL assinada vazou no evento');
    assert.ok(!r.all.includes('token='), 'URL assinada vazou no evento');
  });

  const invalid = {
    'caminho de outro tenant': { att: attachment({ storage_path: 'outro/outbound/a.pdf' }) },
    'caminho com ..': { att: attachment({ storage_path: 'salon/outbound/..' }) },
    'caminho com .. no nome': { att: attachment({ storage_path: 'salon/outbound/a..b.pdf' }) },
    'caminho com subpasta': { att: attachment({ storage_path: 'salon/outbound/x/a.pdf' }) },
    'bucket errado': { att: attachment({ bucket: 'public' }) },
    'tamanho maior que 10 MiB': { att: attachment({ size: 10485761 }) },
    'tamanho zero': { att: attachment({ size: 0 }) },
    'tamanho não inteiro': { att: attachment({ size: 1.5 }) },
    'categoria inválida': { att: attachment({ category: 'sticker' }) },
    'mime inválido': { att: attachment({ mime_type: 'pdf' }) },
    'canal telegram': { att: attachment(), channel: 'telegram' },
    'broadcast_send com anexo': { att: attachment(), command: 'broadcast_send' },
    'close_conversation com anexo': { att: attachment(), command: 'close_conversation' },
  };
  for (const [name, opts] of Object.entries(invalid)) {
    test(label + ': ' + name + ' falha sem enviar nada', async () => {
      const r = await send(router, opts);
      assert.equal(r.result.ok, false, JSON.stringify(r.result));
      assert.ok(r.result.error);
      assert.equal(r.evo.length, 0);
      assert.equal(r.signs.length, 0);
      assert.equal(r.event, undefined);
    });
  }

  test(label + ': anexo fora do WhatsApp avisa em português', async () => {
    const r = await send(router, { att: attachment(), channel: 'telegram' });
    assert.match(r.result.error, /apenas no WhatsApp/);
  });

  test(label + ': falha ao assinar não envia nada', async () => {
    const r = await send(router, { att: attachment(), signFails: true });
    assert.equal(r.result.ok, false);
    assert.match(r.result.error, /Anexo não encontrado/);
    assert.equal(r.evo.length, 0);
    assert.equal(r.event, undefined);
  });

  test(label + ': assinatura vazia não envia nada', async () => {
    const r = await send(router, { att: attachment(), signResponse: {} });
    assert.equal(r.result.ok, false);
    assert.match(r.result.error, /Anexo não encontrado/);
    assert.equal(r.evo.length, 0);
  });

  test(label + ': sem anexo e sem texto continua exigindo message_text', async () => {
    const r = await send(router, { text: '' });
    assert.equal(r.result.ok, false);
    assert.equal(r.evo.length, 0);
  });

  test(label + ': texto puro continua igual', async () => {
    const r = await send(router, { text: 'Olá' });
    assert.equal(r.result.ok, true, JSON.stringify(r.result));
    assert.equal(r.signs.length, 0);
    assert.equal(r.evo[0].url, 'https://evo.test/message/sendText/salon');
    assert.deepEqual(r.evo[0].body, { number: '5521999990000', text: 'Olá' });
    assert.equal(r.event.message_text, 'Olá');
    assert.equal(r.event.raw_payload.media, undefined);
  });
}
