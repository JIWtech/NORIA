// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Usa normalizeText, settingsFor e
// tenantTimeZone. O mesmo horário vale nos dois motores (24/12/2026: antes só o salão lia date_hours e holidays).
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

// Fonte única do horário de funcionamento: coluna tenant_settings.business_hours, depois settings.business_hours,
// depois business_facts.opening_hours. Usada para "aberto agora?" e para os fatos citáveis do horário.
function tenantBusinessHoursSource(context = {}) {
  const settings = settingsFor(context);
  const filled = value => value && typeof value === 'object' && Object.keys(value).length ? value : null;
  return filled(context.settings?.business_hours) || filled(settings.business_hours) || filled(settings.business_facts?.opening_hours);
}

// Horário próprio de uma data (YYYY-MM-DD) ou null, na ordem em que prevalecem sobre o dia da semana: date_hours (horário
// especial da data), holiday + holiday_dates (feriado com data completa) e holidays (MM-DD, fechado todo ano).
function tenantSpecialDateHours(bh, isoDate) {
  const own = hours => !hours || typeof hours !== 'object' ? null : hours.closed === true ? { closed: true }
    : hours.start && hours.end ? { closed: false, start: String(hours.start).trim(), end: String(hours.end).trim() } : null;
  const special = bh.date_hours && typeof bh.date_hours === 'object' && !Array.isArray(bh.date_hours) ? own(bh.date_hours[isoDate]) : null;
  const holiday = Array.isArray(bh.holiday_dates) && bh.holiday_dates.map(String).includes(isoDate) ? own(bh.holiday) : null;
  return special || holiday || (Array.isArray(bh.holidays) && bh.holidays.map(String).includes(isoDate.slice(5)) ? { closed: true } : null);
}

function tenantBusinessHoursStatus(context = {}, referenceDate = new Date()) {
  const timeZone = tenantTimeZone(context);
  const rawBh = tenantBusinessHoursSource(context);

  if (!rawBh) {
    return {
      configured: false,
      is_open: true,
      time_zone: timeZone,
      next_opening: null,
      anomaly: 'BUSINESS_HOURS_UNCONFIGURED'
    };
  }

  let dayKey = '';
  let currentTime = '';
  try {
    const dayFormatter = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'long' });
    const rawDay = dayFormatter.format(referenceDate).toLowerCase();
    dayKey = normalizeText(rawDay).replace(/-feira/g, '').trim();

    const timeFormatter = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false });
    currentTime = timeFormatter.format(referenceDate).trim();
  } catch (err) {
    return {
      configured: false,
      is_open: true,
      time_zone: timeZone,
      next_opening: null,
      anomaly: 'BUSINESS_HOURS_TIMEZONE_ERROR'
    };
  }

  const localDate = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(referenceDate);
  const hoursForDate = (isoDate, dayName) => tenantSpecialDateHours(rawBh, isoDate) || resolveTenantDayHours(rawBh, dayName);
  const todayHours = hoursForDate(localDate, dayKey);
  let isOpen = false;
  if (todayHours?.is_24h) {
    isOpen = true;
  } else if (todayHours && !todayHours.closed && todayHours.start && todayHours.end) {
    isOpen = currentTime >= todayHours.start && currentTime < todayHours.end;
    if (isOpen && rawBh.lunch_start && rawBh.lunch_end) {
      if (currentTime >= rawBh.lunch_start && currentTime < rawBh.lunch_end) {
        isOpen = false;
      }
    }
  }

  let nextOpening = null;
  if (!isOpen) {
    const daysOrder = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
    const dayLabels = {
      domingo: 'domingo',
      segunda: 'segunda-feira',
      terca: 'terça-feira',
      quarta: 'quarta-feira',
      quinta: 'quinta-feira',
      sexta: 'sexta-feira',
      sabado: 'sábado'
    };
    const currentDayIdx = daysOrder.indexOf(dayKey);

    const nextOpenTime = (hours, from) => {
      if (!hours || hours.closed || !hours.start || !hours.end) return null;
      let candidate = from && from > hours.start ? from : hours.start;
      if (!hours.is_24h && rawBh.lunch_start && rawBh.lunch_end
          && candidate >= rawBh.lunch_start && candidate < rawBh.lunch_end) candidate = rawBh.lunch_end;
      return candidate < hours.end ? candidate : null;
    };
    const todayOpening = nextOpenTime(todayHours, currentTime);
    if (todayOpening) {
      nextOpening = {
        offset_days: 0,
        day_key: dayKey,
        day_label: 'hoje',
        time: todayOpening,
        formatted: 'hoje às ' + todayOpening
      };
    } else {
      for (let offset = 1; offset <= 7; offset++) {
        const nextIdx = (currentDayIdx + offset) % 7;
        const nextDayKey = daysOrder[nextIdx];
        const nextDate = new Date(localDate + 'T00:00:00Z');
        nextDate.setUTCDate(nextDate.getUTCDate() + offset);
        const nextDayH = hoursForDate(nextDate.toISOString().slice(0, 10), nextDayKey);
        const nextTime = nextOpenTime(nextDayH);
        if (nextTime) {
          const label = offset === 1 ? 'amanhã' : dayLabels[nextDayKey];
          nextOpening = {
            offset_days: offset,
            day_key: nextDayKey,
            day_label: label,
            time: nextTime,
            formatted: (offset === 1 ? 'amanhã às ' : label + ' às ') + nextTime
          };
          break;
        }
      }
    }
  }

  return {
    configured: true,
    is_open: isOpen,
    current_time: currentTime,
    current_day: dayKey,
    time_zone: timeZone,
    next_opening: nextOpening,
    day_hours: todayHours || null,
    extra_times: businessExtraTimes(rawBh, localDate),
    extra_hours: rawBh.extra_hours || null
  };
}
