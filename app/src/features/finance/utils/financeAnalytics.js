import { normalizeSearchText } from '../../../services/appointments/appointmentAgenda.js';

// Análises do Financeiro a partir do relatório do banco (finance_report). Funções puras: nada aqui lê o Supabase.
// Cada número sai com a natureza dele, mostrada ao cliente:
//   real       – contagem ou valor registrado no sistema;
//   estimado   – preço do catálogo (ou preço manual do cliente) × atendimento registrado;
//   projetado  – depende de uma premissa editável (comparecimento, ticket médio, custo da equipe...);
//   informado  – valor digitado na conversa ou no painel (ex.: sinal de venda), sem conferência financeira.

export const VALUE_KINDS = {
  real: { label: 'Real', hint: 'Registrado no sistema.' },
  estimado: { label: 'Estimado', hint: 'Preço do catálogo ou preço manual × atendimentos registrados.' },
  projetado: { label: 'Projetado', hint: 'Calculado com premissas que você pode editar.' },
  informado: { label: 'Informado', hint: 'Valor informado no atendimento, sem conferência financeira.' },
};

export const ORIGIN_LABELS = {
  ia: 'IA no WhatsApp',
  painel: 'Painel (equipe)',
  outra: 'Outras origens',
  nao_informada: 'Origem não informada',
};

const REALIZED = new Set(['completed', 'done', 'attended']);
const CANCELLED = new Set(['cancelled', 'canceled', 'rejected', 'declined']);
const NO_SHOW = new Set(['no_show']);
const OPEN = new Set(['pending_confirmation', 'scheduled', 'confirmed', 'pending_payment', 'payment_requested',
  'payment_reported', 'reserved', 'aguardando_verificacao']);
const WORKDAYS_PER_MONTH = 22;
const DAYS_PER_MONTH = 30.44;

const toNumber = value => (value === null || value === undefined || value === '' ? null : Number(value));
const share = (part, total) => (total > 0 ? part / total : 0);

const dayFormatters = new Map();
const percentFormatters = new Map();
const MONEY_BRL_DEC = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 });
const MONEY_BRL_INT = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const MONEY_BRL_COMPACT = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0, notation: 'compact' });
const MONTH_LABEL_FMT = new Intl.DateTimeFormat('pt-BR', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const DAY_LABEL_FMT = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'UTC' });

function dayFormatter(timeZone) {
  let fmt = dayFormatters.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormatters.set(timeZone, fmt);
  }
  return fmt;
}

function percentFormatter(digits) {
  let fmt = percentFormatters.get(digits);
  if (!fmt) {
    fmt = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: digits });
    percentFormatters.set(digits, fmt);
  }
  return fmt;
}

// Mesmo serviço escrito com acento, caixa ou espaço diferente cai na mesma linha.
export const serviceKey = normalizeSearchText;

export function normalizeSettings(settings = {}) {
  const pct = (value, fallback) => {
    const number = toNumber(value);
    return Number.isFinite(number) && number >= 0 && number <= 100 ? number : fallback;
  };
  const positive = (value, fallback) => {
    const number = toNumber(value);
    return Number.isFinite(number) && number > 0 ? number : fallback;
  };
  const cents = value => {
    const number = toNumber(value);
    return Number.isFinite(number) && number >= 0 ? Math.round(number) : null;
  };
  return {
    saved: settings.saved === true,
    averageTicketCents: cents(settings.average_ticket_cents),
    attendanceRate: pct(settings.attendance_rate, 85),
    saleConversionRate: pct(settings.sale_conversion_rate, 10),
    monthlyGoalCents: cents(settings.monthly_goal_cents),
    humanMonthlyCostCents: cents(settings.human_monthly_cost_cents),
    humanHoursPerDay: positive(settings.human_hours_per_day, 8),
    humanMinutesPerReply: positive(settings.human_minutes_per_reply, 2),
    followUpWindowDays: positive(settings.follow_up_window_days, 7),
  };
}

// Situação do agendamento para o Financeiro.
export function appointmentBucket(appointment, now = Date.now()) {
  const status = String(appointment?.status || '').toLowerCase();
  const outcome = String(appointment?.outcome || '').toLowerCase();
  if (REALIZED.has(status) || outcome === 'attended') return 'realizado';
  if (NO_SHOW.has(status) || outcome === 'no_show') return 'falta';
  if (CANCELLED.has(status)) return 'cancelado';
  const startsAt = Date.parse(appointment?.starts_at || '');
  if (OPEN.has(status)) return Number.isFinite(startsAt) && startsAt > now ? 'futuro' : 'sem_desfecho';
  return 'outro';
}

// Valor de um agendamento: soma dos serviços com preço; sem preço, o ticket médio do cliente (projetado).
export function appointmentValue(appointment, settings) {
  const items = Array.isArray(appointment?.items) ? appointment.items : [];
  const priced = items.filter(item => Number.isFinite(toNumber(item?.price_cents)));
  const missing = items.length - priced.length;
  const pricedCents = priced.reduce((sum, item) => sum + Number(item.price_cents), 0);
  const ticket = settings.averageTicketCents;
  if (!items.length || !priced.length) {
    return ticket ? { cents: ticket * Math.max(1, missing), basis: 'ticket_medio', kind: 'projetado' }
      : { cents: 0, basis: 'sem_valor', kind: 'estimado' };
  }
  if (missing && ticket) return { cents: pricedCents + ticket * missing, basis: 'ticket_medio', kind: 'projetado' };
  return {
    cents: pricedCents,
    basis: missing ? 'parcial' : priced.some(item => item.basis === 'manual') ? 'manual' : 'catalogo',
    kind: 'estimado',
  };
}

function periodKey(iso, timeZone, granularity) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const day = dayFormatter(timeZone).format(date);
  if (granularity === 'month') return day.slice(0, 7);
  if (granularity === 'week') {
    const [y, m, d] = day.split('-').map(Number);
    const utc = new Date(Date.UTC(y, m - 1, d));
    utc.setUTCDate(utc.getUTCDate() - ((utc.getUTCDay() + 6) % 7));
    return utc.toISOString().slice(0, 10);
  }
  return day;
}

export function pickGranularity(fromIso, toIso) {
  const days = (Date.parse(toIso) - Date.parse(fromIso)) / 86400000;
  if (!Number.isFinite(days) || days <= 35) return 'day';
  return days <= 120 ? 'week' : 'month';
}

// Lista de chaves do período em O(N), para a série não pular dias sem movimento.
function periodKeys(fromIso, toIso, timeZone, granularity) {
  const keys = [];
  const seen = new Set();
  const end = Date.parse(toIso);
  for (let at = Date.parse(fromIso); Number.isFinite(at) && at < end && keys.length < 800; at += 86400000) {
    const key = periodKey(new Date(at).toISOString(), timeZone, granularity);
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

function valued(report, filters, now) {
  const settings = normalizeSettings(report?.settings);
  const attendance = settings.attendanceRate / 100;
  return (Array.isArray(report?.appointments) ? report.appointments : [])
    .filter(item => !filters.origin || item.origin === filters.origin)
    .filter(item => !filters.service || (item.items || []).some(service => serviceKey(service.name) === filters.service))
    .map(item => {
      const bucket = appointmentBucket(item, now);
      const value = appointmentValue(item, settings);
      // Quanto o agendamento conta no faturamento: realizado inteiro; sem desfecho e futuro, pela taxa de comparecimento.
      const weight = bucket === 'realizado' ? 1 : bucket === 'sem_desfecho' || bucket === 'futuro' ? attendance : 0;
      const kind = bucket === 'realizado' ? value.kind : 'projetado';
      return { ...item, bucket, value, weight, expectedCents: Math.round(value.cents * weight), kind };
    });
}

const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);
const kindOf = rows => (rows.some(row => row.kind === 'projetado') ? 'projetado' : 'estimado');

function revenueBlock(rows) {
  let total = 0;
  let realizedCents = 0;
  let pendingCents = 0;
  let attendances = 0;
  let realizedCount = 0;
  let pendingCount = 0;
  let cancelledCents = 0;
  let cancelledCount = 0;
  let noShowCents = 0;
  let noShowCount = 0;
  let hasProjectedRealized = false;

  for (const row of rows) {
    if (row.bucket === 'realizado') {
      realizedCount += 1;
      realizedCents += row.value.cents;
      attendances += row.weight;
      total += row.expectedCents;
      if (row.kind === 'projetado') hasProjectedRealized = true;
    } else if (row.bucket === 'sem_desfecho') {
      pendingCount += 1;
      pendingCents += row.expectedCents;
      attendances += row.weight;
      total += row.expectedCents;
    } else if (row.bucket === 'cancelado') {
      cancelledCount += 1;
      cancelledCents += row.value.cents;
    } else if (row.bucket === 'falta') {
      noShowCount += 1;
      noShowCents += row.value.cents;
    }
  }

  return {
    totalCents: total,
    realizedCents,
    pendingCents,
    attendances,
    realizedCount,
    pendingCount,
    averageTicketCents: attendances > 0 ? Math.round(total / attendances) : 0,
    cancelledCents,
    cancelledCount,
    noShowCents,
    noShowCount,
    kind: pendingCount || hasProjectedRealized ? 'projetado' : 'estimado',
  };
}

function breakdown(rows, keysOf) {
  const groups = new Map();
  for (const row of rows) {
    if (!(row.bucket === 'realizado' || row.bucket === 'sem_desfecho')) continue;
    for (const [key, label, cents] of keysOf(row)) {
      const group = groups.get(key) || { key, label, cents: 0, count: 0, rows: [] };
      group.cents += cents;
      group.count += row.weight;
      group.rows.push(row);
      groups.set(key, group);
    }
  }
  const total = [...groups.values()].reduce((acc, group) => acc + group.cents, 0);
  return [...groups.values()]
    .map(({ rows: grouped, ...group }) => ({ ...group, cents: Math.round(group.cents), share: share(group.cents, total), kind: kindOf(grouped) }))
    .sort((a, b) => b.cents - a.cents || a.label.localeCompare(b.label));
}

// Cada serviço de um agendamento recebe a parte dele do valor esperado (ticket médio dividido igualmente).
function serviceShares(row) {
  const items = row.items || [];
  if (!items.length) return [['__sem_servico', 'Sem serviço informado', row.expectedCents]];
  const priced = items.map(item => toNumber(item.price_cents));
  const known = priced.filter(Number.isFinite).reduce((a, b) => a + b, 0);
  return items.map((item, index) => {
    const part = known > 0 && Number.isFinite(priced[index]) && row.value.basis !== 'ticket_medio'
      ? row.expectedCents * (priced[index] / known)
      : row.expectedCents / items.length;
    return [serviceKey(item.name), item.name, part];
  });
}

function buildSeries(inPeriod, from, to, timeZone, granularity) {
  const series = new Map(periodKeys(from, to, timeZone, granularity).map(key => [key, { key, realizedCents: 0, pendingCents: 0, lostCents: 0 }]));
  for (const row of inPeriod) {
    const key = periodKey(row.starts_at, timeZone, granularity);
    const point = series.get(key) || { key, realizedCents: 0, pendingCents: 0, lostCents: 0 };
    if (row.bucket === 'realizado') point.realizedCents += row.value.cents;
    else if (row.bucket === 'sem_desfecho') point.pendingCents += row.expectedCents;
    else if (row.bucket === 'cancelado' || row.bucket === 'falta') point.lostCents += row.value.cents;
    series.set(key, point);
  }
  return [...series.values()].sort((a, b) => a.key.localeCompare(b.key));
}

function buildFunnelAndRates(inPeriod) {
  const order = ['realizado', 'sem_desfecho', 'futuro', 'cancelado', 'falta'];
  const byBucket = new Map(order.map(bucket => [bucket, { bucket, count: 0, cents: 0 }]));
  for (const row of inPeriod) {
    const step = byBucket.get(row.bucket);
    if (!step) continue;
    step.count += 1;
    step.cents += row.value.cents;
  }
  const funnel = [...byBucket.values()];
  const realized = byBucket.get('realizado').count;
  const cancelled = byBucket.get('cancelado').count;
  const noShow = byBucket.get('falta').count;
  const decided = realized + cancelled + noShow;
  return {
    funnel,
    rates: {
      attendance: share(realized, decided),
      cancellation: share(cancelled, decided),
      noShow: share(noShow, decided),
    },
  };
}

function collectUnpricedServices(rows) {
  const unpriced = new Map();
  for (const row of rows) {
    for (const item of row.items || []) {
      if (!Number.isFinite(toNumber(item.price_cents))) {
        const key = serviceKey(item.name);
        const seen = unpriced.get(key);
        unpriced.set(key, { key, name: seen?.name || item.name, count: (seen?.count || 0) + 1 });
      }
    }
  }
  return [...unpriced.values()].sort((a, b) => b.count - a.count);
}

export function buildFinanceAnalysis(current, previous, filters = {}, now = Date.now()) {
  const settings = normalizeSettings(current?.settings);
  const timeZone = current?.timezone || 'America/Sao_Paulo';
  const from = current?.period?.from;
  const to = current?.period?.to;
  const rows = valued(current, filters, now);
  const inPeriod = rows.filter(row => row.in_period !== false);
  const previousRows = previous ? valued(previous, filters, now).filter(row => row.in_period !== false) : [];
  const revenue = revenueBlock(inPeriod);
  const previousRevenue = previous ? revenueBlock(previousRows) : null;
  const granularity = filters.granularity || pickGranularity(from, to);

  // Agenda: o que já está marcado para os próximos 60 dias, pela taxa de comparecimento.
  const upcoming = rows.filter(row => row.bucket === 'futuro');
  const forecast = {
    bookedCents: sum(upcoming, row => row.value.cents),
    expectedCents: sum(upcoming, row => row.expectedCents),
    count: upcoming.length,
    kind: 'projetado',
  };

  const { funnel, rates } = buildFunnelAndRates(inPeriod);
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  const goalCents = settings.monthlyGoalCents && Number.isFinite(days) && days > 0
    ? Math.round(settings.monthlyGoalCents * (days / DAYS_PER_MONTH)) : null;

  return {
    settings,
    timeZone,
    granularity,
    revenue,
    comparison: previousRevenue ? {
      previousCents: previousRevenue.totalCents,
      delta: previousRevenue.totalCents > 0 ? (revenue.totalCents - previousRevenue.totalCents) / previousRevenue.totalCents : null,
    } : null,
    goal: goalCents ? { goalCents, progress: share(revenue.totalCents, goalCents), kind: 'projetado' } : null,
    series: buildSeries(inPeriod, from, to, timeZone, granularity),
    forecast,
    funnel,
    rates,
    byService: breakdown(inPeriod, serviceShares),
    byCategory: breakdown(inPeriod, row => {
      const items = row.items || [];
      if (!items.length) return [['__sem', 'Sem categoria', row.expectedCents]];
      return items.map(item => [serviceKey(item.category || 'Sem categoria'), item.category || 'Sem categoria', row.expectedCents / items.length]);
    }),
    byOrigin: breakdown(inPeriod, row => [[row.origin || 'nao_informada', ORIGIN_LABELS[row.origin] || ORIGIN_LABELS.nao_informada, row.expectedCents]]),
    noria: noriaValue(current, inPeriod, settings),
    sales: salesAnalysis(current, settings),
    dataQuality: {
      unpricedServices: collectUnpricedServices(rows),
      withoutValue: rows.filter(row => row.value.basis === 'sem_valor').length,
      appointments: inPeriod.length,
    },
  };
}

// Quanto a NORIA evitou que o cliente perdesse. Tudo projetado: depende do valor dos serviços e das premissas.
export function noriaValue(report, rows, settings) {
  const kept = rows.filter(row => ['realizado', 'sem_desfecho', 'futuro'].includes(row.bucket));
  const offHours = kept.filter(row => row.origin === 'ia' && row.booked_off_hours === true);
  const followUp = kept.filter(row => row.after_follow_up === true);
  const counted = new Set([...offHours, ...followUp].map(row => row.id));
  const recoveredCents = sum(kept.filter(row => counted.has(row.id)), row => row.expectedCents);
  const aiReplies = sum(Array.isArray(report?.activity) ? report.activity : [], day => Number(day.ai_replies) || 0);
  const hoursSaved = (aiReplies * settings.humanMinutesPerReply) / 60;
  const hourlyCostCents = settings.humanMonthlyCostCents
    ? settings.humanMonthlyCostCents / (settings.humanHoursPerDay * WORKDAYS_PER_MONTH) : null;
  const laborSavedCents = hourlyCostCents ? Math.round(hoursSaved * hourlyCostCents) : null;
  const followUpStats = report?.follow_up || {};
  const responsiveness = report?.responsiveness || {};
  return {
    totalCents: recoveredCents + (laborSavedCents || 0),
    offHours: { count: offHours.length, cents: sum(offHours, row => row.expectedCents), known: report?.business_hours_known === true },
    followUp: {
      sent: Number(followUpStats.sent) || 0,
      replied: Number(followUpStats.replied) || 0,
      replyRate: share(Number(followUpStats.replied) || 0, Number(followUpStats.sent) || 0),
      appointments: followUp.length,
      cents: sum(followUp, row => row.expectedCents),
      windowDays: Number(followUpStats.window_days) || settings.followUpWindowDays,
    },
    recoveredCents,
    labor: { aiReplies, hoursSaved, laborSavedCents, needsCost: !settings.humanMonthlyCostCents },
    responsiveness: {
      aiMedianSeconds: toNumber(responsiveness.ai_median_seconds),
      offHoursInbound: Number(responsiveness.off_hours_inbound) || 0,
      offHoursAnswered: Number(responsiveness.off_hours_conversations_answered) || 0,
    },
    kind: 'projetado',
  };
}

// Vendas (lojas que usam o funil de vendas): fechamentos são reais; valor sai do ticket médio (projetado).
export function salesAnalysis(report, settings) {
  const sales = report?.sales || {};
  const stages = sales.stages && typeof sales.stages === 'object' ? sales.stages : {};
  const closed = Array.isArray(sales.closed) ? sales.closed : [];
  const leads = Object.values(stages).reduce((acc, value) => acc + (Number(value) || 0), 0);
  const ticket = settings.averageTicketCents;
  const hotOpen = Number(sales.hot_open) || 0;
  return {
    active: leads > 0 || closed.length > 0,
    leads,
    stages: Object.entries(stages).map(([stage, count]) => ({ stage, count: Number(count) || 0 })).sort((a, b) => b.count - a.count),
    closedCount: closed.length,
    conversion: share(closed.length, leads),
    depositsCents: sum(closed, row => Number(row.deposit_cents) || 0),
    closedValueCents: ticket ? closed.length * ticket : null,
    pipelineCents: ticket ? Math.round(hotOpen * ticket * (settings.saleConversionRate / 100)) : null,
    hotOpen,
    needsTicket: !ticket,
  };
}

export function formatMoney(cents, { compact = false } = {}) {
  const value = (Number(cents) || 0) / 100;
  if (compact) return MONEY_BRL_COMPACT.format(value);
  return (Math.abs(value) >= 10000 ? MONEY_BRL_INT : MONEY_BRL_DEC).format(value);
}

export function formatPercent(ratio, digits = 0) {
  return percentFormatter(digits).format(Number(ratio) || 0);
}

export function formatPeriodLabel(key, granularity) {
  if (!key) return '';
  if (granularity === 'month') {
    const [y, m] = key.split('-').map(Number);
    return MONTH_LABEL_FMT.format(new Date(Date.UTC(y, m - 1, 1)));
  }
  const [y, m, d] = key.split('-').map(Number);
  const label = DAY_LABEL_FMT.format(new Date(Date.UTC(y, m - 1, d)));
  return granularity === 'week' ? 'sem. ' + label : label;
}

// Período escolhido no filtro → intervalo [from, to) e o período anterior de mesmo tamanho.
export function resolvePeriod(preset, now = new Date(), custom = {}) {
  const startOfDay = date => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const today = startOfDay(now);
  const tomorrow = new Date(today.getTime() + 86400000);
  let from;
  let to = tomorrow;
  if (preset === 'this_month') from = new Date(today.getFullYear(), today.getMonth(), 1);
  else if (preset === 'last_month') {
    from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    to = new Date(today.getFullYear(), today.getMonth(), 1);
  } else if (preset === '7d') from = new Date(tomorrow.getTime() - 7 * 86400000);
  else if (preset === '90d') from = new Date(tomorrow.getTime() - 90 * 86400000);
  else if (preset === '12m') from = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate() + 1);
  else if (preset === 'custom' && custom.from && custom.to) {
    from = new Date(custom.from + 'T00:00:00');
    to = new Date(new Date(custom.to + 'T00:00:00').getTime() + 86400000);
  } else from = new Date(tomorrow.getTime() - 30 * 86400000);
  if (!(to > from)) to = new Date(from.getTime() + 86400000);
  const length = to.getTime() - from.getTime();
  return {
    from: from.toISOString(), to: to.toISOString(),
    previousFrom: new Date(from.getTime() - length).toISOString(), previousTo: from.toISOString(),
  };
}
