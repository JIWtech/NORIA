const WEEK = ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'];
const DAY_LABEL = {
  segunda: 'Segunda', terca: 'Terça', quarta: 'Quarta', quinta: 'Quinta',
  sexta: 'Sexta', sabado: 'Sábado', domingo: 'Domingo',
};
// Campos auxiliares gravados junto do horário (fuso, origem de uma alteração): nunca são o horário.
const isMetadataKey = key => key === 'timezone' || /_by$/.test(key);

// Formato por dia: { schedule: { segunda: { start, end } | { closed: true }, ... } }. Junta dias seguidos com o
// mesmo horário; o horário que cobre mais dias é o principal e os demais vão em extra ("Sábado: 09:00 às 14:00").
function parseSchedule(schedule) {
  if (!schedule || typeof schedule !== 'object' || Array.isArray(schedule)) return null;
  const ranges = [];
  for (const day of WEEK) {
    const entry = schedule[day];
    const hours = entry && !entry.closed && entry.start && entry.end ? `${entry.start} às ${entry.end}` : null;
    const last = ranges.at(-1);
    if (hours && last && last.hours === hours && WEEK.indexOf(last.to) === WEEK.indexOf(day) - 1) last.to = day;
    else if (hours) ranges.push({ from: day, to: day, hours });
  }
  if (!ranges.length) return null;
  const dayCount = range => WEEK.indexOf(range.to) - WEEK.indexOf(range.from) + 1;
  const groups = [];
  for (const range of ranges) {
    const group = groups.find(item => item.hours === range.hours);
    if (group) { group.ranges.push(range); group.days += dayCount(range); }
    else groups.push({ hours: range.hours, ranges: [range], days: dayCount(range) });
  }
  groups.sort((a, b) => b.days - a.days);
  const label = group => group.days === 7 ? 'Todos os dias' : group.ranges
    .map(range => range.from === range.to ? DAY_LABEL[range.from] : `${DAY_LABEL[range.from]} a ${DAY_LABEL[range.to]}`)
    .join(', ');
  const [main, ...others] = groups;
  return {
    days: label(main),
    time: main.hours,
    extra: others.length ? others.map(group => `${label(group)}: ${group.hours}`).join(' · ') : null,
  };
}

export function parseBusinessHours(bh) {
  if (bh && typeof bh === 'object' && bh.schedule) {
    const fromSchedule = parseSchedule(bh.schedule);
    if (fromSchedule) return fromSchedule;
  }
  if (!bh || typeof bh !== 'object') {
    if (typeof bh === 'string' && bh.trim()) {
      const parts = bh.trim().split('·').map((s) => s.trim());
      if (parts.length >= 2) {
        return { days: parts[0], time: parts[1], extra: parts.slice(2).join(' · ') || null };
      }
      return { days: null, time: bh.trim(), extra: null };
    }
    return null;
  }
  if (Object.keys(bh).length === 0) return null;

  if (bh.start && bh.end) {
    const days = Array.isArray(bh.days) ? bh.days : [];
    let daysLabel = 'Todos os dias';
    if (days.length === 7) {
      daysLabel = 'Todos os dias';
    } else if (days.length === 6 && days.includes('sabado') && !days.includes('domingo')) {
      daysLabel = 'Segunda a Sábado';
    } else if (days.length === 5 && !days.includes('sabado') && !days.includes('domingo')) {
      daysLabel = 'Segunda a Sexta';
    } else if (days.length > 0) {
      const mapDay = {
        segunda: 'Seg', terca: 'Ter', quarta: 'Qua', quinta: 'Qui',
        sexta: 'Sex', sabado: 'Sáb', domingo: 'Dom',
      };
      daysLabel = days.map((d) => mapDay[String(d).toLowerCase()] || d).join(', ');
    }
    return {
      days: daysLabel,
      time: `${bh.start} às ${bh.end}`,
      extra: null,
    };
  }

  if (bh.weekdays) {
    return {
      days: 'Segunda a Sexta',
      time: bh.weekdays,
      extra: bh.saturday ? `Sábado: ${bh.saturday}` : null,
    };
  }

  const values = Object.entries(bh).filter(([key, v]) => typeof v === 'string' && !isMetadataKey(key)).map(([, v]) => v);
  if (values.length > 0) {
    const parts = values[0].split('·').map((s) => s.trim());
    if (parts.length >= 2) {
      return { days: parts[0], time: parts[1], extra: values.length > 1 ? values.slice(1).join(' · ') : null };
    }
    return {
      days: null,
      time: values[0],
      extra: values.length > 1 ? values.slice(1).join(' · ') : null,
    };
  }

  return null;
}

export function formatBusinessHoursSummary(bh) {
  if (!bh || typeof bh !== 'object') return null;
  if (typeof bh === 'string' && bh.trim()) return bh.trim();
  if (Object.keys(bh).length === 0) return null;

  if (bh.schedule) {
    const fromSchedule = parseSchedule(bh.schedule);
    if (fromSchedule) return [fromSchedule.days, fromSchedule.time, fromSchedule.extra].filter(Boolean).join(' · ');
  }

  if (bh.start && bh.end) {
    const days = Array.isArray(bh.days) ? bh.days : [];
    let daysLabel = 'Todos os dias';
    if (days.length === 7) {
      daysLabel = 'Todos os dias';
    } else if (days.length === 6 && days.includes('sabado') && !days.includes('domingo')) {
      daysLabel = 'Segunda a Sábado';
    } else if (days.length === 5 && !days.includes('sabado') && !days.includes('domingo')) {
      daysLabel = 'Segunda a Sexta';
    } else if (days.length > 0) {
      const mapDay = {
        segunda: 'Seg',
        terca: 'Ter',
        quarta: 'Qua',
        quinta: 'Qui',
        sexta: 'Sex',
        sabado: 'Sáb',
        domingo: 'Dom',
      };
      daysLabel = days.map((d) => mapDay[String(d).toLowerCase()] || d).join(', ');
    }
    return `${daysLabel} · ${bh.start} às ${bh.end}`;
  }

  if (bh.weekdays) {
    return `Seg a Sex: ${bh.weekdays}${bh.saturday ? ` · Sáb: ${bh.saturday}` : ''}`;
  }

  const values = Object.entries(bh).filter(([key, v]) => typeof v === 'string' && !isMetadataKey(key)).map(([, v]) => v);
  if (values.length > 0) return values.join(' · ');

  return null;
}
