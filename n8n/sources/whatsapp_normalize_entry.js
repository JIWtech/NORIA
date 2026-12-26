function env(name, fallback = '') {
  try { return $env[name] || fallback; } catch { return fallback; }
}
function text(value) { return String(value || '').trim(); }
function normalizeSlug(value) { return text(value).toLowerCase().replace(/[^a-z0-9_-]/g, ''); }
function normalizeEvent(value) { return text(value).toLowerCase().replace(/_/g, '.'); }

// >>> shared_tenant_identity
// Funções puras projetadas nos nós n8n; manter autocontidas.
function normalizeInstanceKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
}

function channelMatchesInstance(channel, instance) {
  const expected = normalizeInstanceKey(instance);
  if (!expected) return false;
  const config = channel?.config && typeof channel.config === 'object' ? channel.config : {};
  return [channel?.external_id, config.instance_name, config.instance, config.evolution_instance, config.instance_id, config.instanceId]
    .filter(Boolean).map(normalizeInstanceKey).includes(expected);
}
// <<< shared_tenant_identity

const input = typeof $json.body === 'string' ? JSON.parse($json.body || '{}') : ($json.body || $json);
const eventRaw = text(input.event || input.type);
const event = normalizeEvent(eventRaw);
const data = input.data || input;
const key = data.key || data.message?.key || {};
// Evolution pode entregar o identificador opaco (@lid) em remoteJid e o número real em remoteJidAlt.
const primaryJid = text(key.remoteJid || data.remoteJid);
const alternateJid = text(key.remoteJidAlt || data.remoteJidAlt);
const remoteJid = primaryJid.endsWith('@lid') && alternateJid && !alternateJid.endsWith('@lid')
  ? alternateJid
  : text(primaryJid || alternateJid);
const message = data.message || {};
const messageType = text(data.messageType || Object.keys(message)[0] || 'conversation');
const fromMe = key.fromMe === true || data.fromMe === true;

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

// Extrai o texto real de cada tipo de mensagem (texto, legenda, modelo, botões, listas).
function extractMessageContent(msg = {}) {
  const current = unwrapWhatsappMessage({ message: msg });

  // 1. Texto direto ou legendas
  const direct = text(
    current.conversation ||
    current.extendedTextMessage?.text ||
    current.imageMessage?.caption ||
    current.videoMessage?.caption ||
    current.documentMessage?.caption
  );
  if (direct) return { text: direct, type: 'text' };

  // 2. Template Message (Meta HSM / Evolution Template)
  const tm = current.templateMessage || current.hydratedTemplate || current.fourRowTemplate || current.hydratedFourRowTemplate;
  if (tm) {
    const hydrated = tm.hydratedTemplate || tm;
    const bodyText = text(
      hydrated.hydratedContentText ||
      hydrated.contentText ||
      tm.hydratedContentText ||
      tm.contentText
    );
    const titleText = text(
      hydrated.hydratedTitleText ||
      hydrated.titleText ||
      tm.hydratedTitleText ||
      tm.titleText
    );
    const footerText = text(
      hydrated.hydratedFooterText ||
      hydrated.footerText ||
      tm.hydratedFooterText
    );
    const buttons = [];
    const rawButtons = hydrated.templateButtons || hydrated.buttons || tm.buttons || [];
    for (const btn of rawButtons) {
      const btnText = text(
        btn.quickReplyButton?.displayText ||
        btn.urlButton?.displayText ||
        btn.callButton?.displayText ||
        btn.displayText ||
        btn.title
      );
      if (btnText) buttons.push('[' + btnText + ']');
    }
    const parts = [titleText, bodyText, footerText].filter(Boolean);
    if (buttons.length) parts.push(buttons.join(' '));
    const full = parts.join('\n').trim();
    if (full) return { text: full, type: 'template' };
  }

  // 3. Mensagens Interativas (botoes, lista, card)
  const im = current.interactiveMessage || current.interactiveResponseMessage;
  if (im) {
    const header = text(im.header?.title || im.header?.text);
    const body = text(im.body?.text);
    const footer = text(im.footer?.text);
    const parts = [header, body, footer].filter(Boolean);
    const full = parts.join('\n').trim();
    if (full) return { text: full, type: 'interactive' };
  }

  // 4. Resposta de fluxo nativo (listas, formulários e botões modernos do
  // WhatsApp). Evolution expõe a seleção em paramsJson; manter o identificador
  // quando não houver rótulo é preferível ao placeholder [nativeflowresponse].
  const nativeFlow = current.nativeFlowResponseMessage || current.interactiveResponseMessage?.nativeFlowResponseMessage;
  if (nativeFlow) {
    let params = {};
    const rawParams = text(nativeFlow.paramsJson || nativeFlow.params_json || nativeFlow.params);
    if (rawParams) {
      try { params = JSON.parse(rawParams); } catch {}
    }
    const selected = text(
      params.display_text || params.displayText || params.title || params.name ||
      params.description || params.id || params.selection || params.selectedId ||
      nativeFlow.name || nativeFlow.id
    );
    if (selected) return { text: selected, type: 'native_flow_response' };
  }

  // 5. Respostas de botão
  const buttonReply = current.templateButtonReplyMessage || current.buttonsResponseMessage;
  if (buttonReply) {
    const btnText = text(buttonReply.selectedDisplayText || buttonReply.selectedButtonId || buttonReply.selectedId);
    if (btnText) return { text: btnText, type: 'button_reply' };
  }

  // 6. Respostas de lista
  const listReply = current.listResponseMessage;
  if (listReply) {
    const title = text(listReply.title || listReply.singleSelectReply?.selectedRowId);
    const desc = text(listReply.description);
    const full = [title, desc].filter(Boolean).join('\n').trim();
    if (full) return { text: full, type: 'list_reply' };
  }

  return { text: '', type: '' };
}

const extracted = extractMessageContent(message);
let messageText = extracted.text;
let contentType = extracted.type || 'text';
const innerMessage = unwrapWhatsappMessage({ message });
let base64 = text(data.base64 || message.base64 || innerMessage.audioMessage?.base64);
// Mídia dentro de invólucro: vale o tipo do conteúdo, não o do invólucro.
const contentKey = MESSAGE_WRAPPERS.includes(messageType) && Object.keys(innerMessage).find(key => key !== 'messageContextInfo') || messageType;

if (!messageText && contentKey.toLowerCase().includes('audio')) {
  contentType = 'audio';
  messageText = '[audio]';
} else if (!messageText) {
  contentType = contentKey.replace(/Message$/i, '').toLowerCase() || 'unknown';
  messageText = '[' + contentType + ']';
}

const phone = remoteJid.split('@')[0].split(':')[0].replace(/\D/g, '');
const instance = text(input.instance || input.instanceName || input.instanceId || data.instance || data.instanceName || data.instanceId);
let tenantSlug;
let tenantResolution;
const supabaseUrl = text(env('SUPABASE_URL')).replace(/\/$/, '');
const serviceKey = text(env('SUPABASE_SERVICE_ROLE_KEY'));
const isEvolutionOwnerSaved = data.isMyContact === true
  || data.contact?.isMyContact === true
  || input.isMyContact === true;

if (!supabaseUrl || !serviceKey || !instance) throw new Error('NORIA_CHANNEL_RESOLUTION_UNAVAILABLE');
{
  let rows;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // Somente leitura: o banco devolve apenas os canais desta instância, nunca o cadastro de todos os tenants.
      rows = await httpExchange(this.helpers, { method: 'POST', url: `${supabaseUrl}/rest/v1/rpc/magia_resolve_whatsapp_channel`, headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }, body: { p_instance: instance }, json: true, timeout: 7000 });
      break;
    } catch (error) {
      const status = Number(error?.statusCode || 0);
      const errorCode = String(error?.code || error?.cause?.code || '');
      const transient = status === 408 || status === 429 || status >= 500 && status <= 599
        || !status && (['ECONNABORTED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENETUNREACH', 'ECONNREFUSED'].includes(errorCode)
          || /timeout|timed out/i.test(String(error?.message || '')));
      if (attempt !== 0 || !transient) throw new Error('NORIA_CHANNEL_RESOLUTION_UNAVAILABLE');
    }
  }
  // Falha, ambiguidade ou instância sem cadastro param aqui: não existe tenant padrão,
  // e nada pode chegar à gravação do contato.
  if (!Array.isArray(rows)) throw new Error('NORIA_CHANNEL_RESOLUTION_UNAVAILABLE');
  const matches = rows.filter(channel => channelMatchesInstance(channel, instance));
  if (matches.length > 1) throw new Error('NORIA_CHANNEL_AMBIGUOUS');
  const match = matches[0];
  if (!match) throw new Error('NORIA_CHANNEL_UNKNOWN');
  if (match.status !== 'active' || match.tenants?.status !== 'active' || !normalizeSlug(match.tenants?.slug)) throw new Error('NORIA_CHANNEL_INACTIVE');
  tenantSlug = normalizeSlug(match.tenants.slug);
  tenantResolution = { tenant_slug: tenantSlug, source: 'channels.config', channel: match };
}

// Per-tenant ingress forwarding credential. Other existing routes remain opt-in.
// The tenant must come from the channel registry, never a body-supplied slug.
const ingressForwardToken = text(env('NORIA_INGRESS_FORWARD_TOKEN_' + tenantSlug.toUpperCase().replace(/[^A-Z0-9]/g, '_')));
if (ingressForwardToken) {
  const authorization = text($json.headers?.authorization || $json.headers?.Authorization);
  if (tenantResolution.source !== 'channels.config' || authorization !== 'Bearer ' + ingressForwardToken) {
    throw new Error('AUTHENTICATED_INGRESS_REQUIRED');
  }
}

// Classificação de tipo de contato: comercial, salvo ou cliente
// Em JIDs @lid os dígitos são um identificador opaco, não um telefone: nunca classificar como fixo.
const isLandline = !remoteJid.endsWith('@lid') && ((phone.startsWith('55') && phone.length === 12 && ['2', '3', '4', '5'].includes(phone[4]))
  || (phone.length === 10 && ['2', '3', '4', '5'].includes(phone[2])));

const isBusinessAccount = Boolean(
  data.isBusiness ||
  data.isEnterprise ||
  data.verifiedName ||
  data.businessProfile
);

let contactCategory = 'customer';
let contactCategoryLabel = 'Cliente';

if (isLandline || isBusinessAccount) {
  contactCategory = 'commercial';
  contactCategoryLabel = 'Número comercial';
} else if (isEvolutionOwnerSaved) {
  contactCategory = 'saved';
  contactCategoryLabel = 'Contato salvo';
}

// >>> shared_business_contact_name
// Nome que é da própria empresa (ou de um papel genérico), e não da pessoa atendida: o WhatsApp do tenant manda o nome da
// conta como pushName, e gravá-lo trocaria o nome do contato. Projetado pelo build nos nós do Roteador que gravam nome;
// edite aqui e copie para as regiões (ver scripts/lib/shared_regions.cjs).
const KNOWN_TENANT_BUSINESS_PATTERNS = {
  wesley_automoveis: [
    /^(?:g[eê]nesis|wesley)\s*(?:autom[oó]veis|ve[ií]culos|multimarcas|motors|auto)\b/i,
    /^(?:g[eê]nesis\s+autom[oó]veis|wesley\s+autom[oó]veis|wesley_automoveis)$/i,
  ],
  '74b57037-9349-4a9e-889c-b65fb63c983a': [
    /^(?:g[eê]nesis|wesley)\s*(?:autom[oó]veis|ve[ií]culos|multimarcas|motors|auto)\b/i,
    /^(?:g[eê]nesis\s+autom[oó]veis|wesley\s+autom[oó]veis|wesley_automoveis)$/i,
  ],
  clinica_nubia_oficial: [
    /^(?:cl[ií]nica\s+n[uú]bia(?:\s+oficial)?|n[uú]bia\s+oficial|clinica_nubia_oficial|nb\s+bronze(?:\s+n[uú]bia)?)$/i,
  ],
  royal_4x4: [
    /^royal\s+4x4(?:\s+ve[ií]culos)?$/i,
  ],
};

const GENERIC_SYSTEM_ROLES = /^(?:atendente|operador|operadora|suporte|sac|central(?:\s+de\s+atendimento)?|sistema|administrador|admin|bot|robo|noria)$/i;

function isBusinessOrTenantName(candidate, slug = '', inst = '') {
  const trimmed = String(candidate || '').trim();
  if (!trimmed) return false;
  const norm = trimmed.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (GENERIC_SYSTEM_ROLES.test(norm)) return true;

  const slugNorm = String(slug || '').trim().toLowerCase();
  const instNorm = String(inst || '').trim().toLowerCase();

  if (slugNorm && (norm === slugNorm || norm === slugNorm.replace(/_/g, ' '))) return true;
  if (instNorm && (norm === instNorm || norm === instNorm.replace(/_/g, ' '))) return true;

  if (slugNorm) {
    const patterns = KNOWN_TENANT_BUSINESS_PATTERNS[slugNorm];
    if (patterns && patterns.some((re) => re.test(trimmed))) return true;
  }
  if (instNorm) {
    const patterns = KNOWN_TENANT_BUSINESS_PATTERNS[instNorm];
    if (patterns && patterns.some((re) => re.test(trimmed))) return true;
  }

  if (slugNorm || instNorm) {
    if (/\b(?:atendimento|assistente\s+virtual|inteligencia\s+artificial)\b/i.test(norm)) {
      return true;
    }
  }
  return false;
}
// <<< shared_business_contact_name

const eventSupported = !event || ['messages.upsert', 'messages.update'].includes(event);
// Reações, apagamentos/edições e votos são eventos de protocolo, não mensagens:
// não abrem turno da IA nem contam como resposta manual do atendente. secretEncryptedMessage é a edição cifrada, sem texto legível;
// associatedChildMessage é a cópia em alta qualidade da foto ou do vídeo que acabou de chegar.
const nonConversational = ['reactionMessage', 'protocolMessage', 'secretEncryptedMessage', 'associatedChildMessage', 'pollUpdateMessage', 'senderKeyDistributionMessage', 'keepInChatMessage', 'pinInChatMessage']
  .some(type => messageType === type || (Object.keys(message).length > 0 && Object.keys(message).every(key => key === type || key === 'messageContextInfo')));
// ACK/recibo de entrega (messages.update sem conteúdo) não é mensagem: não abre turno.
const statusOnlyUpdate = event === 'messages.update' && Object.keys(message).length === 0;
const ignoredReason = !eventSupported ? 'event_not_supported' : statusOnlyUpdate ? 'status_update_without_message' : !remoteJid ? 'missing_remote_jid' : nonConversational ? 'non_conversational_message' : remoteJid.includes('@g.us') || remoteJid === 'status@broadcast' ? 'group_or_status' : !phone ? 'missing_phone' : '';
const candidatePush = fromMe ? '' : text(data.pushName || data.senderName);
const safeContactName = (!fromMe && candidatePush && !isBusinessOrTenantName(candidatePush, tenantSlug, instance))
  ? candidatePush
  : (fromMe ? '' : phone);

return { json: {
  shouldProcess: !ignoredReason, ignoredReason, event, eventRaw, tenant_slug: tenantSlug, tenant_resolution: tenantResolution,
  instance, remoteJid, phone, messageId: text(key.id || data.id || remoteJid + ':' + Date.now()),
  contactName: safeContactName, messageText, contentType, base64,
  contact_category: contactCategory, contact_category_label: contactCategoryLabel,
  isMyContact: isEvolutionOwnerSaved,
  is_manual_whatsapp_outbound: fromMe, raw_payload: input, channel_type: 'whatsapp',
} };
