// Motor do I&C Salon (n8n/sources/salon/salon_engine.js): feriados com horário próprio, iguais ao CORE compartilhado.
// Em data de business_hours.holiday_dates vale business_hours.holiday no lugar do horário do dia da semana.
// Rodar: node --test scripts/test_salon_holiday_hours.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('../app/node_modules/typescript');

const root = path.join(__dirname, '..');
const salonCode = fs.readFileSync(path.join(root, 'n8n/sources/salon/salon_engine.js'), 'utf8');

// Carrega funções reais do motor do Salon (por nome, via AST) em um escopo controlado.
function loadSalon(names, globals) {
  const ast = ts.createSourceFile('salon.js', salonCode, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const source = ast.statements.filter(ts.isFunctionDeclaration).filter((n) => names.includes(n.name.text)).map((n) => n.getText(ast)).join('\n');
  const keys = Object.keys(globals);
  return new Function(...keys, source + '\nreturn {' + names.join(',') + '};')(...keys.map((key) => globals[key]));
}

const hours = { start: '09:00', end: '19:00', days: ['terca', 'quarta', 'quinta', 'sexta', 'sabado'], timezone: 'America/Sao_Paulo' };
const salon = loadSalon(['tenantBusinessHoursStatus', 'appointmentOutsideBusinessHours', 'resolveTenantDayHours', 'normalizeText', 'tenantTimeZone',
  'businessExtraTimes', 'tenantBusinessHoursSource', 'tenantSpecialDateHours', 'salonUpcomingSpecialDates'],
  { settingsFor: (context) => context.settings?.settings || {} });

test('Salon: em data de feriado vale o horário do feriado', () => {
  const context = { settings: { business_hours: { ...hours, holiday: { start: '10:00', end: '14:00' }, holiday_dates: ['2026-11-20'] } } };
  // 20/11/2026 (sexta, feriado) em São Paulo (UTC-3): 11:00 aberto, 15:00 fechado (seria aberto num dia comum).
  assert.equal(salon.tenantBusinessHoursStatus(context, new Date('2026-11-20T14:00:00Z')).is_open, true);
  assert.equal(salon.tenantBusinessHoursStatus(context, new Date('2026-11-20T18:00:00Z')).is_open, false, 'fora do horário do feriado');
  assert.equal(salon.tenantBusinessHoursStatus(context, new Date('2026-11-19T18:00:00Z')).is_open, true, 'dia comum segue o horário normal');
});

test('Salon: feriado marcado como fechado fecha o dia inteiro', () => {
  const context = { settings: { business_hours: { ...hours, holiday: { closed: true }, holiday_dates: ['2026-11-20'] } } };
  assert.equal(salon.tenantBusinessHoursStatus(context, new Date('2026-11-20T14:00:00Z')).is_open, false);
});

// Revisor semântico do adaptador: o calendário que ele recebe precisa trazer o horário e as datas de feriado,
// senão compara a resposta com o horário normal (reprova resposta certa ou não barra pedido em feriado fechado).
async function reviewerCalendar(businessHours) {
  const { createSalonHelpers } = require('../n8n/sources/salon/conversation_adapter.cjs');
  const db = 'https://db.test';
  const tenant = '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
  const jid = '5511999999999@s.whatsapp.net';
  let calendar = null;
  const helpers = {
    httpRequest: async (options) => {
      const address = options.url.split('?')[0];
      if (address === db + '/rest/v1/tenant_settings') return [{ settings: { business_hours: businessHours } }];
      if (address === db + '/rest/v1/channel_events') return [{ id: 'cur', message_text: 'vocês abrem no feriado?', ai_provider: 'buffer' }];
      if (address.includes('generativelanguage')) {
        const payload = options.body?.contents?.[0]?.parts?.[0]?.text || '';
        if (payload.includes('"calendar"')) calendar = JSON.parse(payload).calendar;
        const system = options.body.system_instruction.parts[0].text;
        if (system.includes('AGENDAMENTOS CONHECIDOS')) {
          return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'No feriado abrimos das 10:00 às 14:00.' }] } }] };
        }
        return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ allowed: true }) }] } }] };
      }
      return [];
    },
  };
  const { TENANT_PROFILES } = require('../n8n/sources/salon/tenant_profiles.cjs');
  const salon = createSalonHelpers(helpers, { tenant_id: tenant, tenant_slug: 'ic_salon', instance: 'ic_saloon', noria_engine_phase: 'single', remoteJid: jid },
    { SUPABASE_URL: db }, TENANT_PROFILES.ic_salon);
  await salon.httpRequest({ method: 'GET', url: db + '/rest/v1/tenant_settings?select=settings&tenant_id=eq.' + tenant, headers: {} });
  await salon.httpRequest({ method: 'GET', url: db + '/rest/v1/channel_events?select=*&tenant_slug=eq.ic_salon&channel_type=eq.whatsapp&external_conversation_id=eq.'
    + encodeURIComponent(jid) + '&or=(ai_provider.is.null,ai_provider.neq.buffer)&order=created_at.desc,id.desc&limit=50', headers: {} });
  await salon.httpRequest({ method: 'POST', url: 'https://generativelanguage.googleapis.com/v1beta/models/x:generateContent',
    body: { system_instruction: { parts: [{ text: 'AGENDAMENTOS CONHECIDOS PELO SISTEMA REGRAS OPERACIONAIS CURTAS' }] },
      contents: [{ role: 'user', parts: [{ text: 'vocês abrem no feriado?' }] }] } }).catch(() => null);
  return calendar;
}

test('Salon: revisor recebe horário e próximas datas de feriado no calendário', async () => {
  const calendar = await reviewerCalendar({ schedule: { sexta: { start: '09:00', end: '19:00' } },
    holiday: { start: '10:00', end: '14:00' }, holiday_dates: ['2020-01-01', '2099-12-25'] });
  assert.ok(calendar, 'revisor não foi chamado');
  assert.equal(calendar.funcionamento.sexta?.start, '09:00', 'grade semanal continua');
  assert.equal(calendar.funcionamento.feriados_horario, '10:00 às 14:00');
  assert.deepEqual(calendar.funcionamento.feriados_datas, ['25/12/2099'], 'só datas de hoje em diante');
});

test('Salon: feriado fechado aparece como fechado para o revisor', async () => {
  const calendar = await reviewerCalendar({ schedule: {}, holiday: { closed: true }, holiday_dates: ['2099-12-25'] });
  assert.equal(calendar.funcionamento.feriados_horario, 'fechado');
});

test('Salon: horário especial por data (date_hours) prevalece sobre o dia da semana e o feriado', () => {
  // Semana da Black da Arte Bronze: 08/12/2026 (terça) só até 13:00; 09/12 fechado neste teste; 10/12 sem exceção.
  const business_hours = { ...hours, holiday: { start: '10:00', end: '11:00' }, holiday_dates: ['2026-12-08'],
    date_hours: { '2026-12-08': { start: '07:00', end: '13:00' }, '2026-12-09': { closed: true } } };
  const context = { settings: { business_hours } };
  assert.equal(salon.tenantBusinessHoursStatus(context, new Date('2026-12-08T11:00:00Z')).is_open, true, '08:00 na data especial');
  assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-12-08T17:00:00Z'), true, '14:00 passa do horário especial');
  assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-12-09T14:00:00Z'), true, 'data especial fechada');
  assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-12-10T20:00:00Z'), false, 'data sem exceção segue a grade');
  const closed = salon.tenantBusinessHoursStatus(context, new Date('2026-12-08T18:00:00Z'));
  assert.equal(closed.is_open, false, '15:00 depois do horário especial');
  assert.equal(closed.next_opening?.day_key, 'quinta', 'pula a quarta 09/12 fechada e abre na quinta');
});

test('Salon: revisor recebe os horários especiais por data de hoje em diante', async () => {
  const calendar = await reviewerCalendar({ schedule: { sexta: { start: '09:00', end: '19:00' } },
    date_hours: { '2020-01-03': { start: '07:00', end: '13:00' }, '2099-12-08': { start: '07:00', end: '13:00' }, '2099-12-09': { closed: true } } });
  assert.deepEqual(calendar.funcionamento['horarios_especiais_por_data (prevalecem sobre o dia da semana)'],
    { '08/12/2099': '07:00 às 13:00', '09/12/2099': 'fechado' });
});

// Gemini real 24/12/2026 (I&C): com date_hours abrindo 25/12, a IA disse que o salão fecha no dia 25; só o revisor recebia as datas.
test('Salon: o redator recebe as datas especiais de hoje até 14 dias, na precedência do motor', () => {
  const now = new Date('2026-12-24T15:00:00Z');
  const dates = extra => salon.salonUpcomingSpecialDates({ settings: { business_hours: { ...hours, ...extra } } }, now);
  assert.deepEqual(dates({ holidays: ['12-25'], date_hours: { '2026-12-25': { start: '09:00', end: '19:00' } } }),
    ['2026-12-25 (sexta-feira): 09:00 às 19:00'], 'date_hours vence holidays');
  assert.deepEqual(dates({ holidays: ['12-25', '01-01'] }), ['2026-12-25 (sexta-feira): fechado', '2027-01-01 (sexta-feira): fechado']);
  assert.deepEqual(dates({ holiday: { start: '10:00', end: '14:00' }, holiday_dates: ['2026-12-26'], holidays: ['12-26'] }), ['2026-12-26 (sábado): 10:00 às 14:00']);
  assert.deepEqual(dates({ date_hours: { '2026-12-23': { closed: true }, '2026-12-24': { closed: true }, '2027-01-07': { closed: true }, '2027-01-08': { closed: true } } }),
    ['2026-12-24 (quinta-feira): fechado', '2027-01-07 (quinta-feira): fechado'], 'de hoje até 14 dias');
  assert.deepEqual(dates({}), []);
  assert.deepEqual(salon.salonUpcomingSpecialDates({ settings: {} }, now), [], 'sem horário configurado');
  // 23h30 de 24/12 em São Paulo já é 25/12 em UTC: vale o dia do tenant.
  assert.deepEqual(salon.salonUpcomingSpecialDates({ settings: { business_hours: { ...hours, date_hours: { '2026-12-24': { closed: true } } } } },
    new Date('2026-12-25T02:30:00Z')), ['2026-12-24 (quinta-feira): fechado']);
});

test('Salon: sem date_hours o revisor não recebe a chave de horários especiais', async () => {
  const calendar = await reviewerCalendar({ schedule: { sexta: { start: '09:00', end: '19:00' } } });
  assert.ok(!Object.keys(calendar.funcionamento).some(key => key.startsWith('horarios_especiais')));
});

test('Salon: sem holiday_dates nada muda', () => {
  const context = { settings: { business_hours: { ...hours, holiday: { start: '10:00', end: '14:00' } } } };
  assert.equal(salon.tenantBusinessHoursStatus(context, new Date('2026-11-20T18:00:00Z')).is_open, true);
});

test('Salon: feriado em business_hours.holidays (MM-DD) fecha o dia e pula para a próxima abertura útil', () => {
  const context = { settings: { settings: { business_hours: { ...hours, holidays: ['11-20'] } } } };
  // 20/11/2026 é sexta-feira (feriado 11-20); sábado 21/11 abre às 09:00.
  const status = salon.tenantBusinessHoursStatus(context, new Date('2026-11-20T14:00:00Z'));
  assert.equal(status.is_open, false);
  assert.equal(status.day_hours?.closed, true);
  assert.equal(status.next_opening?.day_key, 'sabado');
  assert.equal(status.next_opening?.formatted, 'amanhã às 09:00');
});

test('Salon: abertura excepcional prevalece sobre MM-DD na consulta e na guarda do pedido', () => {
  const starts = new Date('2026-11-20T14:00:00Z');
  const business_hours = { ...hours, holidays: ['11-20'], holiday_dates: ['2026-11-20'], holiday: { start: '10:00', end: '14:00' } };
  for (const config of [{ settings: { business_hours } }, { business_hours }]) {
    const context = { settings: config };
    assert.equal(salon.tenantBusinessHoursStatus(context, starts).is_open, true);
    assert.equal(salon.appointmentOutsideBusinessHours(context, starts), false);
    assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-11-20T18:00:00Z'), true);
  }
  assert.equal(salon.appointmentOutsideBusinessHours({ settings: { business_hours: { ...hours, holidays: ['11-20'] } } }, starts), true);
});

// Horários extras da Arte Bronze (04_fim_black.sql, a partir de 11/12/2026): 05h, 06h, 20h, 21h e 22h com taxa.
const arteBronze = { schedule: { segunda: { start: '07:00', end: '20:00' }, terca: { start: '07:00', end: '20:00' },
  quarta: { start: '07:00', end: '20:00' }, quinta: { start: '07:00', end: '20:00' }, sexta: { start: '07:00', end: '20:00' },
  sabado: { start: '07:00', end: '20:00' }, domingo: { start: '07:00', end: '12:00' } },
extra_hours: { times: ['05:00', '06:00', '20:00', '21:00', '22:00'], surcharge_brl: 10, valid_from: '2026-12-11' } };

test('Salon: horário extra aceita o pedido fora do expediente a partir de valid_from', () => {
  const context = { settings: { business_hours: arteBronze } };
  // 11/12/2026 é sexta. Em São Paulo (UTC-3): 05:00 = 08:00Z, 21:00 = 00:00Z do dia 12.
  assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-12-11T08:00:00Z'), false, '05:00 extra');
  assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-12-12T00:00:00Z'), false, '21:00 extra');
  assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-12-11T08:30:00Z'), true, '05:30 não é extra');
  assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-12-11T02:00:00Z'), true, '23:00 do dia 10, antes de valid_from');
  assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-12-10T08:00:00Z'), true, '05:00 do dia 10, antes de valid_from');
  assert.equal(salon.appointmentOutsideBusinessHours(context, '2026-12-11T13:00:00Z'), false, '10:00 dentro do expediente');
  // O extra não abre o expediente da equipe.
  assert.equal(salon.tenantBusinessHoursStatus(context, new Date('2026-12-11T08:00:00Z')).is_open, false);
});

test('Salon: horário extra respeita valid_until, dia fechado e validade inválida', () => {
  const withUntil = { settings: { business_hours: { ...arteBronze, extra_hours: { ...arteBronze.extra_hours, valid_until: '2026-12-31' } } } };
  assert.equal(salon.appointmentOutsideBusinessHours(withUntil, '2026-12-31T08:00:00Z'), false, 'último dia');
  assert.equal(salon.appointmentOutsideBusinessHours(withUntil, '2027-01-01T08:00:00Z'), true, 'depois de valid_until');
  const closedDay = { settings: { business_hours: { ...arteBronze, date_hours: { '2026-12-25': { closed: true } } } } };
  assert.equal(salon.appointmentOutsideBusinessHours(closedDay, '2026-12-25T08:00:00Z'), true, 'Natal fechado, mesmo no horário extra');
  const invalid = { settings: { business_hours: { ...arteBronze, extra_hours: { ...arteBronze.extra_hours, valid_from: 'amanhã' } } } };
  assert.equal(salon.appointmentOutsideBusinessHours(invalid, '2026-12-11T08:00:00Z'), true, 'validade inválida desliga');
  const timestamp = { settings: { business_hours: { ...arteBronze, extra_hours: { ...arteBronze.extra_hours, valid_from: '2026-12-11T00:00:00-03:00' } } } };
  assert.equal(salon.appointmentOutsideBusinessHours(timestamp, '2026-12-11T08:00:00Z'), false, 'valid_from com hora vale pela data');
  assert.deepEqual(salon.businessExtraTimes({ extra_hours: { times: ['05:00', '5h', '24:00', ' 21:00 '] } }, '2026-12-11'), ['05:00', '21:00']);
});

test('Salon: revisor recebe os horários extras, com a data de início quando ainda não valem', async () => {
  const future = await reviewerCalendar({ ...arteBronze, extra_hours: { ...arteBronze.extra_hours, valid_from: '2099-12-11' } });
  assert.deepEqual(future.funcionamento['horarios_extras_de_agendamento_todos_os_dias (com taxa adicional) a partir de 11/12/2099'],
    ['05:00', '06:00', '20:00', '21:00', '22:00']);
  const current = await reviewerCalendar({ ...arteBronze, extra_hours: { times: ['21:00'], valid_from: '2020-01-01' } });
  assert.deepEqual(current.funcionamento.horarios_extras_de_agendamento_todos_os_dias, ['21:00']);
  const expired = await reviewerCalendar({ ...arteBronze, extra_hours: { ...arteBronze.extra_hours, valid_until: '2020-01-01' } });
  assert.ok(!Object.keys(expired.funcionamento).some(key => key.startsWith('horarios_extras')));
  assert.doesNotMatch(JSON.stringify(future.funcionamento), /R\$|surcharge/, 'o valor da taxa não vai ao revisor');
});
