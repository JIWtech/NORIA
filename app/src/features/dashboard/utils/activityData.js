// Dashboard por período: os números vêm da função dashboard_period_metrics do banco
// (supabase/migrations/20261214160000_dashboard_period_metrics.sql), que conta todas as conversas iniciadas no
// período. Aqui só se monta a tela a partir deles: cards, linhas dos cards, horários de pico, Quem atende e funil.

export const DASHBOARD_HOURS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'));

export const DASHBOARD_PERIODS = [
  { id: 'today', label: 'Hoje', description: 'hoje', days: 1 },
  { id: '7d', label: '7 dias', description: 'últimos 7 dias', days: 7 },
  { id: '14d', label: '14 dias', description: 'últimos 14 dias', days: 14 },
  { id: '30d', label: '30 dias', description: 'últimos 30 dias', days: 30 },
  { id: 'all', label: 'Desde sempre', description: 'desde sempre', days: null },
];

export const DEFAULT_DASHBOARD_PERIOD = '7d';

export function getDashboardPeriod(periodId) {
  return DASHBOARD_PERIODS.find((period) => period.id === periodId)
    || DASHBOARD_PERIODS.find((period) => period.id === DEFAULT_DASHBOARD_PERIOD);
}

function toValidDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function startOfDay(date) {
  const day = new Date(date);
  day.setHours(0, 0, 0, 0);
  return day;
}

function addDays(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

const pad = (value) => String(value).padStart(2, '0');
const dayKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const toCount = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

// Início do período: meia-noite local de N-1 dias atrás. "Hoje" é agrupado por hora; os demais, por dia.
export function getPeriodQuery(periodId, now = new Date()) {
  const period = getDashboardPeriod(periodId);
  const reference = toValidDate(now) || new Date();
  return {
    since: period.days ? addDays(startOfDay(reference), -(period.days - 1)) : null,
    bucket: period.id === 'today' ? 'hour' : 'day',
  };
}

// Chaves da série no formato da função do banco: "AAAA-MM-DD" por dia ou "AAAA-MM-DDTHH" por hora.
function getSeriesKeys(period, metrics, now) {
  const today = startOfDay(now);
  if (period.id === 'today') {
    return Array.from({ length: now.getHours() + 1 }, (_, hour) => `${dayKey(today)}T${pad(hour)}`);
  }
  const firstStartedAt = toValidDate(metrics.first_started_at);
  const first = period.days ? addDays(today, -(period.days - 1)) : firstStartedAt && startOfDay(firstStartedAt);
  const keys = [];
  for (let day = first; day && day <= today; day = addDays(day, 1)) keys.push(dayKey(day));
  return keys;
}

function buildTrend(keys, series) {
  const byBucket = new Map((Array.isArray(series) ? series : []).map((item) => [item?.bucket, item]));
  const trend = { conversations: [], aiShare: [], responseSeconds: [], qualified: [] };
  keys.forEach((key) => {
    const item = byBucket.get(key) || {};
    const conversations = toCount(item.conversations);
    const samples = toCount(item.response_samples);
    trend.conversations.push(conversations);
    trend.aiShare.push(conversations > 0 ? Math.round((toCount(item.ai_handled) * 100) / conversations) : 0);
    trend.responseSeconds.push(samples > 0 ? Math.round(toCount(item.response_total) / samples) : 0);
    trend.qualified.push(toCount(item.qualified));
  });
  return trend;
}

function buildPeak(hours, total, days) {
  const counts = DASHBOARD_HOURS.map((_, index) => toCount(Array.isArray(hours) ? hours[index] : 0));
  const maxValue = Math.max(0, ...counts);
  const points = DASHBOARD_HOURS.map((hour, index) => ({
    hour,
    value: counts[index],
    heightPct: counts[index] > 0 ? Math.max(8, Math.round((counts[index] / maxValue) * 100)) : 0,
  }));
  const ranked = [...points].sort((left, right) => right.value - left.value || left.hour.localeCompare(right.hour));
  const primaryPeak = ranked[0];
  const secondaryPeak = ranked.find((point) => point.hour !== primaryPeak.hour && point.value > 0) || null;
  // Média por hora de todo o período (regressão A8: não multiplicar pelo número de dias).
  const averageHourly = total > 0 && days > 0 ? Math.round((total / (days * DASHBOARD_HOURS.length)) * 10) / 10 : 0;
  return { total, averageHourly, maxValue, primaryPeak, secondaryPeak, points };
}

export function getWhoAttendsData(total = 0, iaCount = 0, circleRadius = 36) {
  const humanCount = Math.max(0, total - iaCount);
  const iaPct = total > 0 ? Math.round((iaCount * 100) / total) : 0;
  const humanPct = total > 0 ? Math.max(0, 100 - iaPct) : 0;
  const circumference = 2 * Math.PI * circleRadius;
  const iaStrokeDash = total > 0 ? (iaPct / 100) * circumference : 0;
  const humanStrokeDash = total > 0 ? Math.max(0, circumference - iaStrokeDash) : 0;

  return {
    total,
    iaCount,
    humanCount,
    iaPct,
    humanPct,
    circumference,
    iaStrokeDash,
    humanStrokeDash,
  };
}

export function buildDashboardView(metrics, periodId = DEFAULT_DASHBOARD_PERIOD, now = new Date()) {
  if (!metrics || typeof metrics !== 'object') return null;
  const period = getDashboardPeriod(periodId);
  const reference = toValidDate(now) || new Date();
  const total = toCount(metrics.conversations);
  const aiHandled = toCount(metrics.ai_handled);
  const keys = getSeriesKeys(period, metrics, reference);
  const widthPct = (count) => (total > 0 ? (count * 100) / total : 0);
  const funnelStep = (id, label, count, color) => ({ id, label, count, color, widthPct: widthPct(count) });
  const responseSeconds = Number(metrics.first_response_avg_seconds);

  return {
    period,
    cards: {
      conversations: total,
      aiSharePct: total > 0 ? Math.round((aiHandled * 100) / total) : 0,
      averageFirstResponseSeconds: metrics.first_response_avg_seconds === null || !Number.isFinite(responseSeconds)
        ? null
        : responseSeconds,
      qualifiedLeads: toCount(metrics.qualified),
    },
    trend: buildTrend(keys, metrics.series),
    peak: buildPeak(metrics.hours, total, period.days || keys.length),
    whoAttends: getWhoAttendsData(total, aiHandled),
    funnel: [
      funnelStep('novos', 'Novos contatos', total, '#38bdf8'),
      funnelStep('qualificacao', 'Qualificação IA', toCount(metrics.ai_replied), '#818cf8'),
      funnelStep('qualificados', 'Qualificados', toCount(metrics.qualified), '#a78bfa'),
      funnelStep('agendados', 'Agendados', toCount(metrics.scheduled), '#3b82f6'),
    ],
  };
}

// Com períodos longos a média pode passar de um minuto: "42s", "3min 20s", "1h 30min".
export function formatResponseTime(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(Number(seconds))) return '—';
  const total = Math.max(0, Math.round(Number(seconds)));
  if (total < 60) return `${total}s`;
  if (total < 3600) {
    const rest = total % 60;
    return rest ? `${Math.floor(total / 60)}min ${rest}s` : `${Math.floor(total / 60)}min`;
  }
  const minutes = Math.floor((total % 3600) / 60);
  return minutes ? `${Math.floor(total / 3600)}h ${minutes}min` : `${Math.floor(total / 3600)}h`;
}

function buildSplinePath(coordinates, padding = 4, height = 28) {
  if (coordinates.length <= 1) {
    const p = coordinates[0] || { x: 0, y: height - padding };
    return `M ${p.x},${p.y}`;
  }
  if (coordinates.length === 2) {
    return `M ${coordinates[0].x},${coordinates[0].y} L ${coordinates[1].x},${coordinates[1].y}`;
  }
  let path = `M ${coordinates[0].x},${coordinates[0].y}`;
  const minY = padding;
  const maxY = height - padding;

  for (let i = 0; i < coordinates.length - 1; i += 1) {
    const p0 = coordinates[Math.max(0, i - 1)];
    const p1 = coordinates[i];
    const p2 = coordinates[i + 1];
    const p3 = coordinates[Math.min(coordinates.length - 1, i + 2)];

    let cp1x = Math.round((p1.x + (p2.x - p0.x) / 6) * 10) / 10;
    let cp1y = Math.round((p1.y + (p2.y - p0.y) / 6) * 10) / 10;
    let cp2x = Math.round((p2.x - (p3.x - p1.x) / 6) * 10) / 10;
    let cp2y = Math.round((p2.y - (p3.y - p1.y) / 6) * 10) / 10;

    // Clamp strictly within bounds to guarantee curve never overshoots or dips into negative space
    cp1y = Math.max(minY, Math.min(maxY, cp1y));
    cp2y = Math.max(minY, Math.min(maxY, cp2y));

    path += ` C ${cp1x},${cp1y} ${cp2x},${cp2y} ${p2.x},${p2.y}`;
  }
  return path;
}

export function buildSparklinePaths(values = [], width = 88, height = 28) {
  const safeValues = values.length > 0 ? values : [0];
  const allZero = safeValues.every((value) => value === 0);
  const maxValue = Math.max(1, ...safeValues);
  const step = safeValues.length > 1 ? width / (safeValues.length - 1) : width;
  const padding = 4;
  const usableHeight = height - (padding * 2);

  const coordinates = safeValues.map((value, index) => {
    const x = Math.round(index * step * 10) / 10;
    let y;
    if (allZero) {
      y = height - padding;
    } else {
      const clampedVal = Math.max(0, Math.min(maxValue, value));
      const normalized = clampedVal / maxValue;
      y = Math.round((height - padding - (normalized * usableHeight)) * 10) / 10;
    }
    return { x, y };
  });

  const line = buildSplinePath(coordinates, padding, height);
  const last = coordinates[coordinates.length - 1] || { x: width, y: Math.round(height / 2) };
  return {
    line,
    area: `${line} L ${last.x},${height} L 0,${height} Z`,
    lastPoint: last,
    isZero: allZero,
    hasData: !allZero,
  };
}
