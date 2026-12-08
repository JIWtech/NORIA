// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Agendamentos da conversa: leitura, estado (próximo confirmado e último
// passado) e detalhes da tag. Lê do motor: chatId e turn; usa normalizeText, encodeFilter e supabaseGet.
async function loadAppointments(tenantId, includePrevious = false, includeFutureAcrossSessions = false) {
  const rows = await supabaseGet('/rest/v1/appointments?select=*&tenant_id=eq.' + encodeFilter(tenantId)
    + '&channel_type=eq.whatsapp&external_conversation_id=eq.' + encodeFilter(chatId)
    + (!includePrevious ? '&status=not.in.(cancelled,canceled,completed,done,no_show)&starts_at=gt.' + encodeFilter(new Date().toISOString())
      + (!includeFutureAcrossSessions && turn?.boundary_created_at ? '&created_at=gt.' + encodeFilter(turn.boundary_created_at) : '') : '')
    + '&order=created_at.desc&limit=31');
  if (!Array.isArray(rows)) throw new Error('Appointments unavailable');
  const scoped = includePrevious ? rows : rows.filter(row => {
    if (['cancelled', 'canceled', 'completed', 'done', 'no_show'].includes(row.status) || Date.parse(row.starts_at) <= Date.now()) return false;
    if (includeFutureAcrossSessions && row.status === 'confirmed') return true;
    const session = row.metadata?.conversation_session_id;
    if (session) return session === (turn?.boundary_id || 'initial');
    return !turn?.boundary_created_at || Date.parse(row.created_at) > Date.parse(turn.boundary_created_at);
  });
  return { rows: scoped, error: '', overflow: rows.length > 30 };
}

function appointmentState(rows = [], now = Date.now()) {
  const cancelled = new Set(['cancelled', 'canceled', 'cancelado', 'cancelada', 'deleted']);
  const active = new Set(['scheduled', 'confirmed', 'booked', 'reserved', 'rescheduled', 'pending_payment', 'payment_reported', 'agendado', 'agendada', 'confirmado', 'confirmada']);
  const normalizedRows = rows
    .map((row) => ({ ...row, startsAtMs: Date.parse(row.starts_at || ''), statusKey: normalizeText(row.status || 'scheduled') }))
    .filter((row) => !cancelled.has(row.statusKey) && row.statusKey !== 'pending_confirmation' && Number.isFinite(row.startsAtMs));
  const futureConfirmed = normalizedRows
    .filter((row) => row.startsAtMs > now && active.has(row.statusKey))
    .sort((left, right) => left.startsAtMs - right.startsAtMs)[0] || null;
  const passed = normalizedRows
    .filter((row) => row.startsAtMs <= now)
    .sort((left, right) => right.startsAtMs - left.startsAtMs)[0] || null;

  return {
    rows: normalizedRows,
    futureConfirmed,
    passed,
    hasConfirmed: Boolean(futureConfirmed),
    hasPassed: Boolean(passed),
  };
}

function appointmentTagDetails(rawTail) {
  const details = {};
  const tail = String(rawTail || '').replace(/^\s*[|:;,-]\s*/, '');
  for (const part of tail.split('|')) {
    const [rawKey, ...rawValueParts] = part.split('=');
    const key = normalizeText(rawKey).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    const value = rawValueParts.join('=').trim();
    if (key && value) details[key] = value;
  }
  return details;
}
