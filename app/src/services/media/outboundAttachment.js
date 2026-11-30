import { extensionForKind } from './mediaNormalization.js';

export const OUTBOUND_BUCKET = 'channel-media';
// Limite do bucket channel-media (10 MiB).
export const MAX_OUTBOUND_BYTES = 10485760;

function fileOf(attachment) {
  return attachment?.file || null;
}

function mimeOf(attachment) {
  const file = fileOf(attachment);
  return String(file?.type || attachment?.type || '');
}

function nameOf(attachment) {
  const file = fileOf(attachment);
  return String(file?.name || attachment?.name || '');
}

function sizeOf(attachment) {
  const file = fileOf(attachment);
  return Number(file?.size ?? attachment?.size ?? 0);
}

// A categoria vem sempre do MIME real; o picker "Fotos e Vídeos" marca tudo como image.
export function resolveOutboundCategory(attachment) {
  const mime = mimeOf(attachment).toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'document';
}

// O nome original do arquivo nunca entra no caminho; só a extensão sanitizada.
export function buildOutboundStoragePath(tenantSlug, attachment) {
  const slug = String(tenantSlug || '').trim();
  if (!slug) throw new Error('Operação não identificada para enviar o anexo.');
  const category = resolveOutboundCategory(attachment);
  const ext = String(extensionForKind(category, mimeOf(attachment), nameOf(attachment)))
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '') || 'bin';
  return `${slug}/outbound/${globalThis.crypto.randomUUID()}.${ext}`;
}

// Retorna mensagem de erro em pt-BR ou string vazia quando válido.
export function validateOutboundAttachment(attachment, channelType) {
  if (String(channelType || '').toLowerCase() !== 'whatsapp') return 'Envio de anexo disponível apenas no WhatsApp.';
  const size = sizeOf(attachment);
  if (!fileOf(attachment) || !(size > 0)) return 'O arquivo está vazio.';
  if (size > MAX_OUTBOUND_BYTES) return 'O arquivo é maior que 10 MB. Escolha um arquivo menor.';
  return '';
}

export async function uploadOutboundAttachment(supabase, tenantSlug, attachment) {
  if (!supabase?.storage) throw new Error('Não foi possível enviar o anexo.');
  const file = fileOf(attachment);
  const path = buildOutboundStoragePath(tenantSlug, attachment);
  const mime = mimeOf(attachment) || 'application/octet-stream';
  const { error } = await supabase.storage.from(OUTBOUND_BUCKET).upload(path, file, {
    contentType: mime,
    upsert: false,
  });
  if (error) throw error;
  return {
    bucket: OUTBOUND_BUCKET,
    storage_path: path,
    file_name: nameOf(attachment),
    mime_type: mimeOf(attachment) || 'application/octet-stream',
    size: sizeOf(attachment),
    category: resolveOutboundCategory(attachment),
  };
}

// `base` traz os campos comuns do payload; `attachment` é o objeto do contrato (já enviado ao Storage).
export function buildManualReplyCommands({ base = {}, text = '', attachment = null }) {
  const caption = String(text || '');
  if (!attachment) return [{ ...base, message_text: caption }];
  if (attachment.category === 'audio') {
    const commands = [{ ...base, message_text: '', attachment }];
    if (caption) commands.push({ ...base, message_text: caption });
    return commands;
  }
  return [{ ...base, message_text: caption, attachment }];
}
