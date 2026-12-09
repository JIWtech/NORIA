// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Usa normalizeText; appointmentOutsideBusinessHours usa o
// tenantBusinessHoursStatus de cada motor, que diverge (o do salão também lê datas especiais e feriados).
function resolveTenantDayHours(bh = {}, dayKey = '') {
  if (!bh || typeof bh !== 'object') return null;
  if (bh.is_24h === true) return { closed: false, start: '00:00', end: '23:59', is_24h: true };

  if (bh.schedule && typeof bh.schedule === 'object' && bh.schedule[dayKey]) {
    const s = bh.schedule[dayKey];
    if (s.closed === true) return { closed: true };
    if (s.start && s.end) return { closed: false, start: String(s.start).trim(), end: String(s.end).trim() };
  }

  if (dayKey === 'sabado' && bh.saturday && typeof bh.saturday === 'object') {
    if (bh.saturday.closed === true) return { closed: true };
    if (bh.saturday.start && bh.saturday.end) return { closed: false, start: String(bh.saturday.start).trim(), end: String(bh.saturday.end).trim() };
  }
  if (dayKey === 'domingo' && bh.sunday && typeof bh.sunday === 'object') {
    if (bh.sunday.closed === true) return { closed: true };
    if (bh.sunday.start && bh.sunday.end) return { closed: false, start: String(bh.sunday.start).trim(), end: String(bh.sunday.end).trim() };
  }

  if (Array.isArray(bh.days)) {
    const normDays = bh.days.map(d => normalizeText(String(d || '')).toLowerCase());
    if (!normDays.includes(dayKey)) return { closed: true };
  }

  if (bh.weekdays) {
    if (Array.isArray(bh.weekdays)) {
      const normW = bh.weekdays.map(d => normalizeText(String(d || '')).toLowerCase());
      if (!normW.includes(dayKey)) return { closed: true };
    } else if (['sabado', 'domingo'].includes(dayKey)) {
      return { closed: true };
    }
  }

  if (bh.start && bh.end) {
    if (dayKey === 'domingo' && (!Array.isArray(bh.days) || !bh.days.map(d => normalizeText(String(d)).toLowerCase()).includes('domingo'))) {
      return { closed: true };
    }
    return { closed: false, start: String(bh.start).trim(), end: String(bh.end).trim() };
  }

  return null;
}

// Horários extras (business_hours.extra_hours, 09/12/2026): horários de agendamento fora do expediente, com taxa
// (surcharge_brl), de valid_from a valid_until (AAAA-MM-DD no fuso do tenant). Não abrem o expediente da equipe: só
// aceitam pedido nesses horários. Devolve os HH:MM válidos na data; validade com data inválida desliga os extras.
function businessExtraTimes(bh, isoDate) {
  const extra = bh && bh.extra_hours && typeof bh.extra_hours === 'object' && !Array.isArray(bh.extra_hours) ? bh.extra_hours : null;
  if (!extra || !Array.isArray(extra.times)) return [];
  const limit = value => (value === undefined || value === null || value === '' ? ''
    : /^\d{4}-\d{2}-\d{2}/.test(String(value)) ? String(value).slice(0, 10) : null);
  const from = limit(extra.valid_from), until = limit(extra.valid_until);
  if (from === null || until === null || (from && isoDate < from) || (until && isoDate > until)) return [];
  return extra.times.map(time => String(time).trim()).filter(time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time));
}

// Pedido para dia fechado ou horário fora do funcionamento configurado do tenant não é gravado. Sem configuração ou sem
// regra conhecida para o dia, não bloqueia (a equipe confirma o pedido pendente). Horário extra da data (extra_times do
// status) aceita o pedido fora do expediente, mas não em dia fechado.
function appointmentOutsideBusinessHours(context, startsAt) {
  const status = tenantBusinessHoursStatus(context, new Date(startsAt));
  const day = status?.configured ? status.day_hours : null;
  if (!day || day.is_24h) return false;
  if (day.closed === true) return true;
  if (status.is_open === false && Array.isArray(status.extra_times) && status.extra_times.includes(status.current_time)) return false;
  return status.is_open === false;
}
