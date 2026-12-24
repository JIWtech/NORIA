// Horário de silêncio das mensagens que a empresa envia por iniciativa própria (follow-ups e disparos), no fuso do tenant:
// 21:00-06:00 por padrão; settings.follow_up_quiet_hours = { start: 'HH:MM', end: 'HH:MM' } troca a janela, e início igual
// ao fim a desliga. Projetado pelo build nos dois despachantes; edite aqui e copie para as regiões (ver
// scripts/lib/shared_regions.cjs). As mensagens de agendamento usam a mesma regra no banco (magia_quiet_hours_active).
const DEFAULT_FOLLOW_UP_QUIET_HOURS = { start: '21:00', end: '06:00' };
function clockMinutes(value) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(value || '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
function localMinutes(now, timeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  return Number(parts.find(part => part.type === 'hour').value) * 60 + Number(parts.find(part => part.type === 'minute').value);
}
// Fim da janela em curso, ou null fora dela.
function quietWindowEnd(settings, now = new Date()) {
  const configured = settings.follow_up_quiet_hours;
  const custom = [clockMinutes(configured?.start), clockMinutes(configured?.end)];
  const [start, end] = custom.every(value => value !== null) ? custom
    : [clockMinutes(DEFAULT_FOLLOW_UP_QUIET_HOURS.start), clockMinutes(DEFAULT_FOLLOW_UP_QUIET_HOURS.end)];
  if (start === end) return null;
  let current;
  try { current = localMinutes(now, String(settings.timezone || '').trim() || 'America/Sao_Paulo'); }
  catch (_) { current = localMinutes(now, 'America/Sao_Paulo'); }
  const inside = start < end ? current >= start && current < end : current >= start || current < end;
  if (!inside) return null;
  const due = new Date(now.getTime() + ((end - current + 1440) % 1440) * 60000);
  due.setUTCSeconds(0, 0);
  return due;
}
// O fuso do tenant fica na coluna timezone de tenant_settings; sem ela, vale o que estiver em settings.
function tenantSettingsFromRows(rows) {
  const row = Array.isArray(rows) ? rows[0] : null;
  return { ...(row?.settings || {}), ...(row?.timezone ? { timezone: String(row.timezone) } : {}) };
}
