// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Pedido de agendamento aguardando confirmação da equipe
// (settings.appointment_request): configuração, repetição do pedido pendente e gravação ou cancelamento otimista.
// Lê do motor: chatId; usa parseAppointmentStartAt, settingsFor, normalizeText e os auxiliares REST do Supabase.
// Só vale no caminho legado: os outros têm autoridade própria sobre reserva. Configuração inválida nunca grava pedido.

// O pedido só aceita o nome exato de um serviço ativo do catálogo; a lista vem do catálogo do tenant, nunca do código.
function bookingServiceNamesRule(catalog) {
  const names = [...new Set((Array.isArray(catalog?.matches) ? catalog.matches : [])
    .map(item => String(item?.name || '').trim()).filter(Boolean))];
  if (!names.length) return [];
  return ['- No campo servicos, use somente nomes exatos desta lista do catálogo, sem acrescentar palavras: ' + names.join('; ')
    + '. Se o que a pessoa pediu não corresponder claramente a um desses nomes, pergunte qual deles é o desejado antes de registrar.'];
}

function groundingIsFullName(value) {
  const normalizedName = normalizeText(value)
    .replace(/[^a-z\s'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalizedName || normalizedName.length > 160) return false;
  const particles = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
  // Reject conversational expressions even when they contain two words.
  // The name_evidence check still requires the customer's original message.
  const conversational = new Set(['meu', 'minha', 'nome', 'sou', 'pode', 'ser', 'quero', 'prefiro', 'confirmo']);
  const words = normalizedName.split(' ');
  if (words.some(part => conversational.has(part))) return false;
  const significant = words.filter(part => part.length >= 2 && !particles.has(part));
  return significant.length >= 2;
}

function appointmentRequestConfig(context) {
  const settings = settingsFor(context);
  const config = settings.appointment_request;
  if (config?.mode !== 'operator_confirmation') return null;
  const valid = ['received_template', 'confirmation_template', 'slot_rejected_template'].every(key => typeof config[key] === 'string' && config[key].trim())
    && !settings.grounding_mode && settings.noria_turn_pipeline?.enabled !== true && settings.appointment_scheduling?.enabled !== true;
  return { ...config, valid };
}

function keepsAiOnTeamReview(context) {
  const request = settingsFor(context).appointment_request;
  return request?.mode === 'operator_confirmation' && request.team_review_control === 'manual_reply';
}

function repeatsPendingAppointmentRequest(action, pending, context) {
  if (!pending || !['create', 'update'].includes(action?.kind) || Date.parse(pending.starts_at) <= Date.now()) return false;
  const saved = pending.metadata || {};
  const proposedStart = parseAppointmentStartAt(action.date || saved.requested_date, action.time || saved.requested_time, context);
  if (!proposedStart || Date.parse(proposedStart) !== Date.parse(pending.starts_at)) return false;
  const serviceKey = values => JSON.stringify(values.map(normalizeText).sort());
  const sameServices = !action.services.length || serviceKey(action.services) === serviceKey(saved.services || []);
  return sameServices && [
    [action.customerName, saved.customer_name], [action.professional, saved.professional], [action.firstVisit, saved.first_visit],
  ].every(([proposed, previous]) => !proposed || normalizeText(proposed) === normalizeText(previous));
}

function appointmentRequestSnapshotPath(context, open) {
  if (open.metadata?.confirmation_state) throw new Error('APPOINTMENT_REQUEST_BUSY');
  return '/rest/v1/appointments?tenant_id=eq.' + encodeFilter(context.tenant.id)
    + '&channel_type=eq.whatsapp&external_conversation_id=eq.' + encodeFilter(chatId)
    + '&id=eq.' + encodeFilter(open.id) + '&status=eq.pending_confirmation'
    + (open.updated_at ? '&updated_at=eq.' + encodeFilter(open.updated_at) : '&updated_at=is.null')
    + (open.metadata?.request_version == null ? '&metadata->>request_version=is.null'
      : '&metadata->>request_version=eq.' + encodeFilter(open.metadata.request_version))
    + '&metadata->>confirmation_state=is.null';
}

async function writeContextualAppointmentRequest(context, open, fields, details, requestKey) {
  if (open?.metadata?.request_key === requestKey) return open;
  const metadata = { ...(open?.metadata || {}), ...details, source: 'ai_appointment_request', request_key: requestKey,
    request_version: (Number(open?.metadata?.request_version) || 0) + 1, request_updated_at: new Date().toISOString() };
  const payload = { ...fields, metadata };
  let rows;
  try {
    rows = open
      ? await supabasePatch(appointmentRequestSnapshotPath(context, open), { ...payload, updated_at: new Date().toISOString() })
      : await supabasePost('/rest/v1/appointments', { ...payload, tenant_id: context.tenant.id, channel_type: 'whatsapp',
        external_conversation_id: String(chatId), status: 'pending_confirmation' });
  } catch (error) {
    if (supabaseErrorText(error).includes('appointments_one_open_request_idx')) throw new Error('APPOINTMENT_REQUEST_CHANGED');
    throw error;
  }
  if (!rows?.[0]?.id) throw new Error('APPOINTMENT_REQUEST_CHANGED');
  return rows[0];
}

async function cancelContextualAppointmentRequest(context, open) {
  if (!open) throw new Error('APPOINTMENT_REQUEST_NOT_OPEN');
  const now = new Date().toISOString();
  const rows = await supabasePatch(appointmentRequestSnapshotPath(context, open), { status: 'cancelled', updated_at: now,
    metadata: { ...open.metadata, cancel_reason: 'customer_cancelled', cancelled_by: 'ai', cancelled_at: now } });
  if (!rows?.[0]?.id) throw new Error('APPOINTMENT_REQUEST_CHANGED');
  return { cancelled: true, appointment: rows[0] };
}
