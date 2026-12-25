// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Agendamento direto pela tag da resposta: leitura da tag, data e hora no
// fuso do tenant, criação, sinal informado e rótulo da data. Lê do motor: chatId, tenantSlug, message e
// activeTenantTimeZone; usa normalizeText, tenantTimeZone, settingsFor, paymentSignalSettingsFor, loadAppointments,
// appointmentTagDetails, env e os auxiliares REST do Supabase.
function parseAppointmentCreationTag(text) {
  const source = String(text || '').replace(/\[A[C\u00c7][A\u00c3]O\s*:/gi, '[ACAO:');
  const match = source.match(new RegExp(String.raw`\[ACAO\s*:\s*(?:CRIAR_AGENDAMENTO|AGENDAMENTO_CONFIRMADO)([^\]]*)\]`, 'i'));
  if (!match) return null;

  const details = appointmentTagDetails(match[1]);

  return {
    customerName: details.nome || details.cliente || details.customer_name || '',
    service: details.servico || details.service || '',
    date: details.data || details.date || '',
    time: details.hora || details.horario || details.time || '',
    durationMinutes: Number(details.duracao || details.duration || 60),
    status: normalizeText(details.status || details.situacao || details.estado || ''),
    raw: match[0],
  };
}

function isoDateInTenantTimezone(offsetDays = 0, context = {}) {
  const base = new Date(Date.now() + Number(offsetDays || 0) * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: tenantTimeZone(context),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(base);
}

function parseAppointmentStartAt(dateValue, timeValue, context = {}) {
  const rawDateText = String(dateValue || '').trim();
  const dateText = normalizeText(rawDateText);
  const timeMatch = normalizeText(timeValue).match(/(\d{1,2})(?::|h)?(\d{2})?/);
  if (!dateText || !timeMatch) return null;
  let normalizedDate = rawDateText;
  if (['hoje', 'hj'].includes(dateText)) normalizedDate = isoDateInTenantTimezone(0, context);
  else if (dateText === 'amanha') normalizedDate = isoDateInTenantTimezone(1, context);
  else if (dateText.includes('depois de amanha')) normalizedDate = isoDateInTenantTimezone(2, context);
  const iso = normalizedDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const br = normalizedDate.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  let year, month, day;
  if (iso) [year, month, day] = iso.slice(1).map(Number);
  else if (br) {
    day = Number(br[1]); month = Number(br[2]);
    year = br[3] ? Number(br[3]) : Number(new Intl.DateTimeFormat('en-CA', { timeZone: tenantTimeZone(context), year: 'numeric' }).format(new Date()));
    if (year < 100) year += 2000;
    // Sem ano escrito, data que ficou mais de seis meses para trás é a do ano que vem (em dezembro, "05/01").
    if (!br[3] && Date.UTC(year, month - 1, day) < Date.now() - 183 * 86400000) year += 1;
  } else return null;
  const hour = Number(timeMatch[1]), minute = Number(timeMatch[2] || 0);
  if (![year, month, day, hour, minute].every(Number.isFinite)
    || month < 1 || month > 12 || day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  const zone = tenantTimeZone(context);
  const target = Date.UTC(year, month - 1, day, hour, minute, 0);
  let candidate = target;
  const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(formatter.formatToParts(new Date(candidate)).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
    const rendered = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
    candidate += target - rendered;
  }
  const check = Object.fromEntries(formatter.formatToParts(new Date(candidate)).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
  if (check.year !== year || check.month !== month || check.day !== day || check.hour !== hour || check.minute !== minute) return null;
  return new Date(candidate).toISOString();
}

async function createAppointmentFromTag(context, tagData, contactName) {
  const settings = settingsFor(context);
  if (!tagData) return { created: false, reason: 'no_appointment_tag' };

  const startsAt = parseAppointmentStartAt(tagData.date, tagData.time, context);
  if (!startsAt) return { created: false, reason: 'invalid_appointment_datetime', tag: tagData };

  const configuredDuration = Number(settings.appointment_duration_minutes || 60);
  const duration = Number.isFinite(tagData.durationMinutes) && tagData.durationMinutes > 0 ? Math.min(Math.max(tagData.durationMinutes, 15), 480) : Math.min(Math.max(configuredDuration, 15), 480);
  const endsAt = new Date(new Date(startsAt).getTime() + duration * 60 * 1000).toISOString();
  const safeContactName = tagData.customerName || contactName || 'Contato';
  const safeService = tagData.service || 'Atendimento';
  const title = safeService + ' - ' + safeContactName;
  const configuredStatus = normalizeText(settings.default_ai_appointment_status || 'pending_payment');
  const paymentConfig = paymentSignalSettingsFor(context);
  const paymentRequired = paymentConfig.enabled || configuredStatus === 'pending_payment';
  const requestedStatus = normalizeText(tagData.status || configuredStatus || 'pending_payment');
  const allowedStatuses = new Set(['pending_payment', 'scheduled', 'confirmed', 'reserved']);
  const appointmentStatus = paymentRequired
    ? 'pending_payment'
    : (allowedStatuses.has(requestedStatus) ? requestedStatus : 'pending_payment');

  const existingPath = '/rest/v1/appointments?select=id,title,starts_at,status' + '&tenant_id=eq.' + encodeFilter(context.tenant.id) + '&channel_type=eq.whatsapp' + '&external_conversation_id=eq.' + encodeFilter(String(chatId)) + '&starts_at=eq.' + encodeFilter(startsAt) + '&limit=1';
  const existing = await supabaseGet(existingPath).catch(() => []);
  if (Array.isArray(existing) && existing.length) return { created: false, duplicate: true, appointment: existing[0], startsAt, endsAt, tag: tagData };

  const payload = {
    tenant_id: context.tenant.id,
    title,
    starts_at: startsAt,
    ends_at: endsAt,
    status: appointmentStatus,
    contact_name: safeContactName,
    channel_type: 'whatsapp',
    external_conversation_id: String(chatId),
    notes: appointmentStatus === 'pending_payment'
      ? 'Pre-agendamento criado pela IA. Aguardando pagamento do sinal.'
      : 'Criado automaticamente pela IA a partir da conversa.',
    metadata: { source: 'ai_conversation', tenant_slug: tenantSlug, service: safeService, customer_name: safeContactName, requested_date: tagData.date, requested_time: tagData.time, duration_minutes: duration, whatsapp_chat_id: String(chatId), whatsapp_message_id: message?.message_id ? String(message.message_id) : null, payment_status: appointmentStatus === 'pending_payment' ? 'awaiting_signal' : 'not_required' },
  };

  const saved = await supabasePost('/rest/v1/appointments', payload, 'return=representation');
  const row = Array.isArray(saved) ? saved[0] : saved;
  return { created: true, appointment: row, startsAt, endsAt, status: appointmentStatus, tag: tagData };
}

// Agendamento que recebe o aviso de sinal pago: o único aguardando pagamento. Sem gravar, para o motor decidir antes.
function paymentReportCandidate(rows = []) {
  const candidates = rows.filter(row => ['pending_payment', 'reserved', 'payment_requested'].includes(row.status));
  if (candidates.length > 1) return { target: null, reason: 'ambiguous_payment_appointment' };
  return candidates[0] ? { target: candidates[0] } : { target: null, reason: 'appointment_not_found' };
}

async function markLatestAppointmentPaymentReported(context) {
  const { target, reason } = paymentReportCandidate((await loadAppointments(context.tenant.id)).rows);
  if (!target) return { updated: false, reason };
  const payload = {
    status: 'payment_reported', metadata: {
      ...target.metadata,
      payment_status: 'reported_by_customer', payment_reported_at: new Date().toISOString()
    }, updated_at: new Date().toISOString()
  };
  const saved = await supabasePatch('/rest/v1/appointments?id=eq.' + encodeFilter(target.id)
    + '&tenant_id=eq.' + encodeFilter(context.tenant.id) + '&status=eq.' + encodeFilter(target.status), payload);
  if (saved.length !== 1) throw new Error('Appointment changed during payment report');
  return { updated: true, appointment: saved[0], previous_status: target.status };
}

function appointmentDateLabel(appointment) {
  if (!appointment?.starts_at) return 'data nao informada';
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: activeTenantTimeZone || env('APP_TIMEZONE', 'America/Sao_Paulo'),
  }).format(new Date(appointment.starts_at));
}
