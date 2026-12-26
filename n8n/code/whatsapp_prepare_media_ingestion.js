// Ingestion infrastructure only. This node materializes an n8n-native binary
// item; a dedicated HTTP Request node owns the Storage upload.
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

// >>> shared_http_exchange
// Chamada HTTP dos motores, do Roteador e dos disparadores. O erro do helper do n8n chega ao nó de código sem status nem
// corpo; por isso a resposta é pedida inteira e o erro é montado aqui, com o que o serviço respondeu. Projetado pelo build;
// edite aqui e copie para as regiões (ver scripts/lib/shared_regions.cjs).
async function httpExchange(httpHelpers, options) {
  const response = await httpHelpers.httpRequest({ ...options, returnFullResponse: true, ignoreHttpStatusErrors: true });
  const complete = response && typeof response === 'object' && Number.isInteger(response.statusCode) && 'body' in response;
  if (!complete) return response;
  if (response.statusCode < 400) return response.body;
  const error = new Error('Request failed with status code ' + response.statusCode);
  error.statusCode = response.statusCode;
  error.response = { status: response.statusCode, headers: response.headers || {}, data: response.body };
  error.message = supabaseRaisedToken(error) || error.message;
  throw error;
}

// The exception token a database function raised (PostgREST answers RAISE EXCEPTION with HTTP 400), so a failed
// call is recorded by its contract error instead of the HTTP client's generic message. Only our own uppercase tokens.
function supabaseRaisedToken(error) {
  const candidates = [error?.response?.data, error?.response?.body, error?.error,
    error?.cause?.response?.data, error?.cause?.response?.body, error?.context?.data];
  for (let data of candidates) {
    if (typeof data === 'string' && data.length <= 16384) {
      try { data = JSON.parse(data); } catch { continue; }
    }
    const message = data && typeof data === 'object' ? data.message : null;
    if (typeof message === 'string' && /^[A-Z][A-Z0-9_:]{5,80}$/.test(message)) return message;
  }
  return '';
}
// <<< shared_http_exchange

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

// >>> shared_media_ingestion_error
// Erro de mídia gravado no evento: curto, em uma linha e sem URL.
function compactMediaError(error, fallback) {
  return String(error?.message || error || fallback)
    .replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 180);
}
// <<< shared_media_ingestion_error

function env(name) { return String($env[name] || '').trim(); }
// >>> shared_tenant_credentials
// Nome do cliente nas variáveis de ambiente do n8n (EVOLUTION_API_KEY_ARTE_BRONZE) e chave do Gemini do cliente
// (GEMINI_API_KEY_<CLIENTE>), senão a geral. Usa o env de cada nó; a chave nunca vem do banco.
function envSuffix(tenantSlug) { return String(tenantSlug || '').toUpperCase().replace(/[^A-Z0-9]/g, '_'); }
function geminiKeyFor(tenantSlug) {
  const suffix = envSuffix(tenantSlug);
  return (suffix && env('GEMINI_API_KEY_' + suffix)) || env('GEMINI_API_KEY');
}
// WhatsApp (Evolution) só do próprio cliente, sem valor geral de reserva: nunca envia pelo número de outro.
function evolutionFor(tenantSlug) {
  const suffix = envSuffix(tenantSlug);
  return { baseUrl: env('EVOLUTION_API_URL_' + suffix).replace(/\/$/, ''), apiKey: env('EVOLUTION_API_KEY_' + suffix), instance: env('EVOLUTION_INSTANCE_' + suffix) };
}
// <<< shared_tenant_credentials

function extensionFor(kind, mimeType, fileName = '') {
  const fromName = String(fileName).match(/\.([a-z0-9]{1,12})$/i)?.[1];
  if (fromName) return fromName.toLowerCase();
  const byMime = {
    'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
    'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/webm': 'webm',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/3gpp': '3gp',
    'application/pdf': 'pdf',
  };
  return byMime[mimeType] || (kind === 'sticker' ? 'webp' : kind === 'document' ? 'bin' : kind);
}

function allowedMime(kind, mimeType) {
  const allowed = {
    image: ['image/jpeg', 'image/png', 'image/webp'],
    sticker: ['image/webp'],
    audio: ['audio/ogg', 'audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/m4a', 'audio/wav', 'audio/x-wav', 'audio/aac', 'audio/flac', 'audio/webm'],
    video: ['video/mp4', 'video/webm', 'video/3gpp'],
  };
  return kind === 'document'
    ? /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(mimeType)
    : Boolean(allowed[kind]?.includes(mimeType));
}

function magicFor(mimeType, bytes) {
  if (!bytes || bytes.length < 4) throw new Error('media_payload_empty');
  const magic = Buffer.from(bytes.subarray(0, Math.min(bytes.length, 12))).toString('hex');
  const has = (...expected) => expected.every((byte, index) => bytes[index] === byte);
  const mime = String(mimeType || '').toLowerCase();
  if ((mime === 'image/jpeg' || mime === 'image/jpg') && !has(0xff, 0xd8, 0xff)) throw new Error('media_magic_mismatch');
  if (mime === 'image/png' && !has(0x89, 0x50, 0x4e, 0x47)) throw new Error('media_magic_mismatch');
  if (mime === 'image/webp' && (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP')) throw new Error('media_magic_mismatch');
  if (mime === 'audio/ogg' && !has(0x4f, 0x67, 0x67, 0x53)) throw new Error('media_magic_mismatch');
  if (mime === 'application/pdf' && !has(0x25, 0x50, 0x44, 0x46)) throw new Error('media_magic_mismatch');
  if (['video/mp4', 'audio/mp4', 'audio/m4a'].includes(mime) && !bytes.subarray(0, Math.min(bytes.length, 32)).toString('ascii').includes('ftyp')) throw new Error('media_magic_mismatch');
  return magic;
}

const input = $json;
const queued = input.queued || {};
const sourceMedia = whatsappSourceMedia(unwrapWhatsappMessage(input.raw_payload));
const descriptor = sourceMedia && mediaDescriptor(sourceMedia);
const eventId = String(queued.event_id || '').trim();
const messageId = String(input.messageId || '').trim();
const limit = 10 * 1024 * 1024;

if (!descriptor || !eventId || queued.duplicate) {
  return { json: { ...input, media_ingestion: { present: Boolean(descriptor), should_upload: false, skipped: queued.duplicate ? 'duplicate' : 'not_media' } } };
}

const bucket = String($env.WHATSAPP_MEDIA_BUCKET || 'channel-media').trim();
const safeChat = String(input.remoteJid || '').replace(/[^a-zA-Z0-9._-]/g, '_');
const safeMessageId = messageId.replace(/[^a-zA-Z0-9._-]/g, '_');
const base = {
  ...descriptor,
  origin: input.is_manual_whatsapp_outbound ? 'whatsapp_fromMe' : 'inbound',
  bucket,
  storagePath: [String(input.tenant_slug || '').replace(/[^a-zA-Z0-9_-]/g, ''), 'whatsapp', safeChat, `${safeMessageId}.${extensionFor(descriptor.kind, descriptor.mimeType, descriptor.fileName)}`].join('/'),
  encoding: 'binary',
  verified: false,
};

function failed(status, error) {
  return { json: { ...input, media_ingestion: { present: true, should_upload: false, event_id: eventId, external_message_id: messageId, media: { ...base, status, error: compactMediaError(error, status) } } } };
}

if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(bucket)) return failed('storage_error', 'media_storage_bucket_invalid');
if (!allowedMime(descriptor.kind, descriptor.mimeType)) return failed('unsupported', 'media_format_unsupported');
if (descriptor.size > limit) return failed('too_large', 'media_too_large');

function downloadFailure(error) {
  const status = Number(error?.statusCode || 0);
  if (status === 401 || status === 403) return 'evolution_auth_failed';
  if ([408, 425, 429, 500, 502, 503, 504].includes(status) || /timeout|timed out|econnreset|socket|temporar|rate.?limit/i.test(String(error?.message || error || ''))) return 'evolution_download_transient';
  return 'evolution_download_failed';
}

let downloaded;
let downloadError = null;
try {
  const evolution = evolutionFor(input.tenant_slug);
  const request = {
    method: 'POST',
    url: evolution.baseUrl + '/chat/getBase64FromMediaMessage/' + encodeURIComponent(String(input.instance || evolution.instance)),
    headers: { apikey: evolution.apiKey, 'Content-Type': 'application/json' },
    body: { message: { key: { id: messageId, remoteJid: input.remoteJid, fromMe: Boolean(input.is_manual_whatsapp_outbound) } }, convertToMp4: false },
    json: true, timeout: 30000,
  };
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try { downloaded = await httpExchange(this.helpers, request); break; }
    catch (error) {
      downloadError = error;
      if (attempt === 2 || downloadFailure(error) !== 'evolution_download_transient') break;
    }
  }
} catch (error) {
  downloadError = error;
}
if (!downloaded) return failed('download_failed', downloadFailure(downloadError));

try {
  const mimeType = String(downloaded.mimetype || downloaded.mimeType || descriptor.mimeType).split(';')[0].trim().toLowerCase();
  const base64 = String(downloaded.base64 || '').replace(/^data:[^,]+;base64,/, '');
  if (!allowedMime(descriptor.kind, mimeType)) throw new Error('media_format_unsupported');
  if (!base64) throw new Error('media_payload_missing');
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new Error('media_invalid_base64');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length) throw new Error('media_payload_empty');
  if (bytes.length > limit) throw new Error('media_too_large');
  const magic = magicFor(mimeType, bytes);
  const media = { ...base, mimeType, size: bytes.length, storagePath: base.storagePath.replace(/\.[^.]+$/, `.${extensionFor(descriptor.kind, mimeType, descriptor.fileName)}`), status: 'pending', magic };
  const binary = await this.helpers.prepareBinaryData(bytes, media.fileName || `whatsapp-${messageId}.${extensionFor(descriptor.kind, mimeType, descriptor.fileName)}`, mimeType);
  return {
    json: { ...input, media_ingestion: { present: true, should_upload: true, event_id: eventId, external_message_id: messageId, expectedSize: bytes.length, mimeType, magic, media } },
    binary: { media_file: binary },
  };
} catch (error) {
  const code = String(error?.message || '');
  return failed(code === 'media_too_large' ? 'too_large' : code === 'media_payload_missing' ? 'missing_binary' : code === 'media_magic_mismatch' || code === 'media_format_unsupported' ? 'unsupported' : 'storage_error', code || 'media_prepare_failed');
}
