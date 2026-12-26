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
