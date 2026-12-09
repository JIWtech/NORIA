// Flyers do tenant (settings.flyers, 09/12/2026): imagens do Storage que a IA envia sob demanda, com a tag
// [ENVIAR_FLYER:<id>], ou que o painel envia em etapas do agendamento (payment.confirmation_flyer_id e
// appointment_request.deposit_request_flyer_id). Projetado pelo build no motor de salão e no roteador de comandos; edite
// aqui e copie para as regiões (ver scripts/lib/shared_regions.cjs). Não lê nada do motor nem do roteador: tudo vem por
// parâmetro.
const FLYER_STORAGE_BUCKET = 'product-catalog';
const FLYER_ID_PATTERN = /^[a-z0-9_]{2,64}$/;
const FLYER_TAG_PATTERN = /\[ENVIAR_FLYER\s*:\s*([a-z0-9_]{2,64})\s*\]/i;

function normalizeFlyerId(value) {
  return String(value || '').trim().toLowerCase();
}

// Limite de validade: null quando não há, false quando a data é inválida.
function flyerDateLimit(value) {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? false : date;
}

// Utilizável agora: ativo, id válido, imagem do próprio tenant no bucket público do catálogo e dentro da validade.
// Validade com data inválida tira o flyer: uma tabela de preços nova não pode sair antes da hora.
function flyerIsUsable(flyer, tenantSlug, now) {
  if (!flyer || typeof flyer !== 'object' || flyer.active !== true) return false;
  if (!FLYER_ID_PATTERN.test(normalizeFlyerId(flyer.id))) return false;
  if (flyer.storage_bucket !== FLYER_STORAGE_BUCKET) return false;
  const storagePath = String(flyer.storage_path || '').trim();
  if (!tenantSlug || !storagePath || storagePath.includes('..') || !storagePath.startsWith(tenantSlug + '/')) return false;
  if (flyer.mime_type && !/^image\//i.test(String(flyer.mime_type))) return false;
  const from = flyerDateLimit(flyer.valid_from), until = flyerDateLimit(flyer.valid_until);
  if (from === false || until === false) return false;
  return !(from && now < from) && !(until && now > until);
}

function activeTenantFlyers(settings, tenantSlug, now = new Date()) {
  const list = settings && Array.isArray(settings.flyers) ? settings.flyers : [];
  return list.filter(flyer => flyerIsUsable(flyer, tenantSlug, now))
    .map(flyer => ({ ...flyer, id: normalizeFlyerId(flyer.id), storage_path: String(flyer.storage_path).trim() }));
}

function findActiveFlyer(settings, tenantSlug, flyerId, now = new Date()) {
  const id = normalizeFlyerId(flyerId);
  if (!id) return null;
  return activeTenantFlyers(settings, tenantSlug, now).find(flyer => flyer.id === id) || null;
}

function extractFlyerTag(text) {
  const match = String(text || '').match(FLYER_TAG_PATTERN);
  return match ? match[1].toLowerCase() : null;
}

// URL pública e dados do envio. `media` segue o formato de mídia dos eventos do painel; quem envia acrescenta a origem.
function flyerDelivery(flyer, supabaseUrl) {
  const base = String(supabaseUrl || '').replace(/\/+$/, '');
  const url = base + '/storage/v1/object/public/' + flyer.storage_bucket + '/'
    + flyer.storage_path.split('/').map(encodeURIComponent).join('/');
  const mimeType = String(flyer.mime_type || 'image/jpeg').trim();
  const fileName = String(flyer.file_name || (flyer.id + '.jpg')).trim();
  const caption = String(flyer.caption || '').trim();
  return { url, mimeType, fileName, caption, media: { kind: 'image', category: 'image', status: 'stored', verified: true,
    bucket: flyer.storage_bucket, storagePath: flyer.storage_path, url, mimeType, fileName, caption } };
}
