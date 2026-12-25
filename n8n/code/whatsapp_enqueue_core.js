const input = $json;
const base = String($env.SUPABASE_URL || '').replace(/\/$/, '');
const key = $env.SUPABASE_SERVICE_ROLE_KEY;
let text = String(input.messageText || '').trim();

// >>> shared_message_envelope
// Abre os invólucros da mensagem do WhatsApp (temporária, visualização única, documento com legenda), em qualquer ordem, e
// devolve o conteúdo. Projetado pelo build nos nós de entrada do Roteador; edite aqui e copie para as regiões (ver
// scripts/lib/shared_regions.cjs).
const MESSAGE_WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'documentWithCaptionMessage'];
function unwrapWhatsappMessage(raw) {
  let message = raw?.data?.message || raw?.message || raw || {};
  for (let depth = 0; depth < 5; depth += 1) {
    const wrapper = MESSAGE_WRAPPERS.find(key => message[key]?.message);
    if (!wrapper) break;
    message = message[wrapper].message;
  }
  return message;
}
// <<< shared_message_envelope

const mediaMessage = unwrapWhatsappMessage(input.raw_payload);

function referralText(value, max = 500) {
  const text = (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) ? String(value).trim() : '';
  return text.length > 0 && text.length <= max ? text : '';
}

function referralFromEvolution(raw = {}) {
  // Evolution has emitted externalAdReply in a few different wrapper shapes
  // across versions. Search only known message/context wrappers, with a hard
  // depth cap, so ad context is not lost before the Sales Core sees it.
  const root = raw && typeof raw === 'object' ? raw : {};
  const queue = [{ value: root, depth: 0 }];
  const seen = new Set();
  const wrapperKeys = [
    'data','message','contextInfo','messageContextInfo','quotedMessage',
    'ephemeralMessage','viewOnceMessage','viewOnceMessageV2','documentWithCaptionMessage',
    'extendedTextMessage','imageMessage','videoMessage','documentMessage','audioMessage',
    'buttonsResponseMessage','templateButtonReplyMessage','interactiveResponseMessage'
  ];
  let adReply = null;
  while (queue.length && !adReply) {
    const { value, depth } = queue.shift();
    if (!value || typeof value !== 'object' || seen.has(value) || depth > 6) continue;
    seen.add(value);
    if (value.externalAdReply && typeof value.externalAdReply === 'object') { adReply = value.externalAdReply; break; }
    if (value.contextInfo?.externalAdReply && typeof value.contextInfo.externalAdReply === 'object') { adReply = value.contextInfo.externalAdReply; break; }
    if (value.messageContextInfo?.externalAdReply && typeof value.messageContextInfo.externalAdReply === 'object') { adReply = value.messageContextInfo.externalAdReply; break; }
    for (const key of wrapperKeys) {
      const child = value[key];
      if (child && typeof child === 'object') queue.push({ value: child, depth: depth + 1 });
    }
  }
  if (!adReply) return null;
  const referral = { source: 'external_ad_reply' };
  const fields = [['title', 'title'], ['body', 'body'], ['sourceId', 'source_id'], ['sourceUrl', 'source_url'], ['mediaType', 'media_type']];
  for (const [from, to] of fields) {
    const value = referralText(adReply[from]);
    if (value) referral[to] = value;
  }
  return Object.keys(referral).length > 1 ? referral : null;
}

// A pergunta automatica do catalogo WhatsApp pode carregar produto citado em
// productMessage, referencedProduct ou quotedMessage, nao em externalAdReply.
// Guardamos somente ids/titulo: preco e foto devem vir do catalogo atual.
function catalogReferenceFromEvolution(raw = {}) {
  const queue=[{value:raw,depth:0}], seen=new Set();
  const wrappers=['data','message','contextInfo','messageContextInfo','quotedMessage',
    'extendedTextMessage','conversation','productMessage','ephemeralMessage',
    'viewOnceMessage','viewOnceMessageV2','interactiveResponseMessage','imageMessage'];
  while (queue.length) {
    const {value,depth}=queue.shift();
    if (!value||typeof value!=='object'||seen.has(value)||depth>7) continue;
    seen.add(value);
    const ref=value.productMessage?.product || value.productMessage?.productSnapshot
      || value.referencedProduct || value.contextInfo?.referencedProduct
      || value.messageContextInfo?.referencedProduct || null;
    if (ref && typeof ref==='object') {
      const productId=referralText(ref.productId||ref.product_id||ref.id,220);
      const retailerId=referralText(ref.retailerId||ref.retailer_id||ref.sku,220);
      const title=referralText(ref.title||ref.name,500);
      if (productId||retailerId||title) return {
        source:'whatsapp_catalog_product',product_id:productId,
        retailer_id:retailerId,title
      };
    }
    for (const key of wrappers) {
      const child=value[key];
      if (child && typeof child==='object') queue.push({value:child,depth:depth+1});
    }
  }
  return null;
}

const catalogReferral = catalogReferenceFromEvolution(input.raw_payload);
const referral = referralFromEvolution(input.raw_payload);

let contentType = String(input.contentType || 'text').toLowerCase();
let sourceMedia = null;
let audioMetadata = null;

const salesMedia = input.core_sales ? (mediaMessage.imageMessage ? 'image' : mediaMessage.documentMessage ? 'document' : '') : '';

if (mediaMessage.imageMessage) {
  contentType = 'image';
  const img = mediaMessage.imageMessage;
  sourceMedia = {
    kind: 'image',
    mime_type: String(img.mimetype || 'image/jpeg').split(';')[0].trim().toLowerCase(),
    caption: String(img.caption || ''),
    file_length: Number(img.fileLength) || 0,
    width: Number(img.width) || 0,
    height: Number(img.height) || 0,
  };
  if (salesMedia && !text.startsWith('[' + salesMedia + ']')) text = '[' + salesMedia + ']\n' + text;
} else if (mediaMessage.audioMessage) {
  contentType = 'audio';
  const aud = mediaMessage.audioMessage;
  sourceMedia = {
    kind: 'audio',
    mime_type: String(aud.mimetype || 'audio/ogg').split(';')[0].trim().toLowerCase(),
    duration: Number(aud.seconds) || 0,
    file_length: Number(aud.fileLength) || 0,
  };
  audioMetadata = { seconds: Number(aud.seconds) || 0, bytes: Number(aud.fileLength) || 0 };
  if (!text.startsWith('[audio]')) text = '[audio]';
} else if (mediaMessage.videoMessage) {
  contentType = 'video';
  const vid = mediaMessage.videoMessage;
  sourceMedia = {
    kind: 'video',
    mime_type: String(vid.mimetype || 'video/mp4').split(';')[0].trim().toLowerCase(),
    caption: String(vid.caption || ''),
    duration: Number(vid.seconds) || 0,
    file_length: Number(vid.fileLength) || 0,
    width: Number(vid.width) || 0,
    height: Number(vid.height) || 0,
  };
  if (!text.startsWith('[video]')) text = '[video]' + (text ? '\n' + text : '');
} else if (mediaMessage.documentMessage) {
  contentType = 'document';
  const doc = mediaMessage.documentMessage;
  sourceMedia = {
    kind: 'document',
    mime_type: String(doc.mimetype || 'application/octet-stream').split(';')[0].trim().toLowerCase(),
    file_name: String(doc.fileName || ''),
    caption: String(doc.caption || ''),
    file_length: Number(doc.fileLength) || 0,
  };
  if (salesMedia && !text.startsWith('[' + salesMedia + ']')) text = '[' + salesMedia + ']\n' + text;
} else if (mediaMessage.stickerMessage) {
  contentType = 'sticker';
  const stk = mediaMessage.stickerMessage;
  sourceMedia = {
    kind: 'sticker',
    mime_type: String(stk.mimetype || 'image/webp').split(';')[0].trim().toLowerCase(),
    file_length: Number(stk.fileLength) || 0,
    width: Number(stk.width) || 0,
    height: Number(stk.height) || 0,
    is_animated: Boolean(stk.isAnimated),
  };
  if (!text.startsWith('[sticker]')) text = '[sticker]';
} else if (contentType === 'audio') {
  const aud = input.raw_payload?.data?.message?.audioMessage || {};
  audioMetadata = { seconds: Number(aud.seconds) || 0, bytes: Number(aud.fileLength) || 0 };
  sourceMedia = { kind: 'audio', mime_type: 'audio/ogg', duration: audioMetadata.seconds, file_length: audioMetadata.bytes };
  if (!text.startsWith('[audio]')) text = '[audio]';
}

const isFragment = text.split(/\s+/).length <= 2 && !/[?!.]$/.test(text);
const quiet = Math.max(input.core_quiet_ms, isFragment ? input.core_fragment_ms : 0);
// Real send time (seconds): lets the Motor recognise messages delivered far too late, e.g. after a reconnect.
const sentAtRaw = input.raw_payload?.data?.messageTimestamp;
const sentAt = Number(sentAtRaw?.low ?? sentAtRaw);
const messageTimestamp = Number.isFinite(sentAt) && sentAt > 0 ? Math.floor(sentAt > 1e12 ? sentAt / 1000 : sentAt) : 0;
const pendingMedia = sourceMedia ? {
  kind: sourceMedia.kind,
  category: sourceMedia.kind,
  source: 'whatsapp',
  status: 'pending',
  verified: false,
  caption: sourceMedia.caption || '',
  fileName: sourceMedia.file_name || '',
  mimeType: sourceMedia.mime_type || '',
  size: Number(sourceMedia.file_length || 0),
  duration: Number(sourceMedia.duration || 0),
  width: Number(sourceMedia.width || 0) || null,
  height: Number(sourceMedia.height || 0) || null,
} : null;

const queued = await this.helpers.httpRequest({
  method: 'POST',
  url: base + '/rest/v1/rpc/magia_enqueue_turn',
  headers: { apikey: key, Authorization: 'Bearer ' + key },
  body: {
    p_tenant: input.tenant_id,
    p_chat: input.remoteJid,
    p_instance: input.instance,
    p_quiet_ms: quiet,
    p_message: {
      id: input.messageId,
      text,
      name: input.contactName,
      raw: {
        channel_type: 'whatsapp',
        content_type: contentType,
        // O build troca pela revisão do motor.
        core_revision: 'preenchida_pelo_build',
        ...(messageTimestamp ? { message_timestamp: messageTimestamp } : {}),
        ...(sourceMedia ? { source_media: sourceMedia } : {}),
        ...(pendingMedia ? { media: pendingMedia } : {}),
        ...(salesMedia ? { sales_media_type: salesMedia } : {}),
        ...(audioMetadata ? { audio_metadata: audioMetadata } : {}),
        ...(referral ? { referral } : {}),
        ...(catalogReferral ? { catalog_referral: catalogReferral } : {}),
        ...(input.contact_category ? { contact_category: input.contact_category, contact_category_label: input.contact_category_label } : {})
      }
    }
  },
  json: true,
  timeout: 10000,
});

return { json: { ...input, messageText: text, contentType, queued, core_wait_seconds: Math.ceil(quiet / 1000) + 1 } };
