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

// >>> shared_message_media
// Descrição da mídia de uma mensagem do WhatsApp já sem invólucros: source_media (como veio) e o descritor de
// raw_payload.media. Projetado pelo build nos nós de entrada do Roteador; edite aqui e copie para as regiões (ver
// scripts/lib/shared_regions.cjs).
const WHATSAPP_MEDIA_TYPES = [['image', 'imageMessage', 'image/jpeg'], ['audio', 'audioMessage', 'audio/ogg'], ['video', 'videoMessage', 'video/mp4'],
  ['document', 'documentMessage', 'application/octet-stream'], ['sticker', 'stickerMessage', 'image/webp']];
// O tamanho pode vir como inteiro de 64 bits partido em { low, high }.
function mediaNumber(value) {
  if (Number.isFinite(Number(value))) return Math.max(0, Number(value));
  if (value && typeof value === 'object' && Number.isFinite(Number(value.low))) {
    return (Number(value.low) >>> 0) + (Number(value.high || 0) >>> 0) * 4294967296;
  }
  return 0;
}
// knownKind: tipo já reconhecido na entrada, para a mensagem que chega sem o conteúdo da mídia.
function whatsappSourceMedia(message, knownKind = '') {
  const [kind, key, defaultMime] = WHATSAPP_MEDIA_TYPES.find(([, name]) => message[name] && typeof message[name] === 'object')
    || WHATSAPP_MEDIA_TYPES.find(([name]) => name === knownKind) || [];
  if (!kind) return null;
  const raw = message[key] || {};
  return {
    kind,
    mime_type: String(raw.mimetype || raw.mimeType || defaultMime).split(';')[0].trim().toLowerCase(),
    caption: String(raw.caption || ''),
    file_name: String(raw.fileName || raw.file_name || ''),
    file_length: mediaNumber(raw.fileLength ?? raw.file_length),
    duration: mediaNumber(raw.seconds ?? raw.duration),
    width: mediaNumber(raw.width),
    height: mediaNumber(raw.height),
    ...(kind === 'sticker' ? { is_animated: Boolean(raw.isAnimated) } : {}),
  };
}
function mediaDescriptor(source) {
  return { kind: source.kind, category: source.kind, source: 'whatsapp', caption: source.caption, fileName: source.file_name, mimeType: source.mime_type,
    size: source.file_length, duration: source.duration, width: source.width || null, height: source.height || null };
}
// <<< shared_message_media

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
const sourceMedia = whatsappSourceMedia(unwrapWhatsappMessage(input.raw_payload), contentType === 'audio' ? 'audio' : '');
const mediaKind = sourceMedia?.kind || '';
const salesMedia = input.core_sales && ['image', 'document'].includes(mediaKind) ? mediaKind : '';
if (mediaKind) {
  contentType = mediaKind;
  // Marcador lido pelos motores. Imagem e documento só o recebem nas lojas; nas outras operações o texto segue como veio.
  const tag = '[' + mediaKind + ']';
  if (!text.startsWith(tag)) {
    if (mediaKind === 'audio' || mediaKind === 'sticker') text = tag;
    else if (mediaKind === 'video') text = tag + (text ? '\n' + text : '');
    else if (salesMedia) text = tag + '\n' + text;
  }
}

const isFragment = text.split(/\s+/).length <= 2 && !/[?!.]$/.test(text);
const quiet = Math.max(input.core_quiet_ms, isFragment ? input.core_fragment_ms : 0);
// Real send time (seconds): lets the Motor recognise messages delivered far too late, e.g. after a reconnect.
const sentAtRaw = input.raw_payload?.data?.messageTimestamp;
const sentAt = Number(sentAtRaw?.low ?? sentAtRaw);
const messageTimestamp = Number.isFinite(sentAt) && sentAt > 0 ? Math.floor(sentAt > 1e12 ? sentAt / 1000 : sentAt) : 0;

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
        ...(sourceMedia ? { source_media: sourceMedia, media: { ...mediaDescriptor(sourceMedia), status: 'pending', verified: false } } : {}),
        ...(salesMedia ? { sales_media_type: salesMedia } : {}),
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
