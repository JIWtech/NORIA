// Despachante das mensagens automáticas de agendamento (nó "Processar Mensagens de Agendamento" do roteador).
// Contrato: reserva pela RPC; o Gemini escreve a mensagem a partir de um contexto fechado (voz, objetivo e fatos do
// tenant, mais os dados do agendamento), com o modelo e a reserva de cota do atendimento; a auditoria determinística
// confere o texto; só então confere o agendamento de novo, envia pela instância Evolution do próprio tenant, grava o
// evento sem mover o card e encerra a reserva. Falha do Gemini ou auditoria reprovada vai para nova tentativa, sem
// frase pronta. Nada sai para a rede: Gemini, Supabase e Evolution são falsos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { asN8n } = require('./lib/n8n_http.cjs');

const code = fs.readFileSync(path.join(__dirname, '../n8n/code/whatsapp_appointment_messages_dispatch.js'), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const HOUR = 3600000;
const at = offsetMs => new Date(Date.now() + offsetMs).toISOString();
const TZ = 'America/Sao_Paulo';
const fmt = (iso, options) => new Intl.DateTimeFormat('pt-BR', { ...options, timeZone: TZ }).format(new Date(iso));
const dateLabel = iso => fmt(iso, { weekday: 'long', day: 'numeric', month: 'long' });
const dateShort = iso => fmt(iso, { day: '2-digit', month: '2-digit' });
const timeLabel = iso => fmt(iso, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const CONTEXT = {
  objective: 'Perguntar como ficou o bronze; lembrar os cuidados; convidar para a manutenção.',
  facts: ['Depois: evitar banho quente por 2 dias.', 'Manutenção: retorno de 3 a 15 dias depois da sessão.'],
  max_chars: 600, questions: 1, voice: 'Thaís, da Arte Bronze, no feminino', ai_model: 'gemini-2.5-flash', gemini_daily_limit: 80, attempt: 1,
};
// Atendimento de ontem (exatamente 24 horas antes de agora, no mesmo fuso): o dia relativo é "ontem".
const YESTERDAY = at(-24 * HOUR);
function job(overrides = {}) {
  return { job_id: 'job-1', lease_token: 'lease-1', kind: 'aftercare', tenant_id: 'tenant-a', tenant_slug: 'arte_bronze',
    appointment_id: 'appt-1', slot_at: YESTERDAY, external_conversation_id: '5521988887777@s.whatsapp.net',
    contact_name: 'Maria Souza', title: 'Máquina 360', starts_at: YESTERDAY, ends_at: new Date(Date.parse(YESTERDAY) + HOUR).toISOString(),
    services: ['Máquina 360', 'Clareamento dos pelos'], timezone: TZ, message_context: CONTEXT, ...overrides };
}
const ENV = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'fake', EVOLUTION_API_URL_ARTE_BRONZE: 'https://evo.test',
  EVOLUTION_API_KEY_ARTE_BRONZE: 'fake', EVOLUTION_INSTANCE_ARTE_BRONZE: 'testes_arte_bronze', GEMINI_API_KEY: 'fake-gemini' };
const DISTRIBUTED = { GEMINI_RATE_SCOPE: 'noria', GEMINI_MAX_RPM: '10', GEMINI_MAX_TPM: '100000', GEMINI_MAX_RPD: '1000' };
const AFTERCARE_TEXT = 'Oi, Maria! Como ficou seu bronze? ☀️ Lembre de evitar banho quente por 2 dias. '
  + 'A manutenção é de 3 a 15 dias depois da sessão 🤎 Beijo, Thaís';
const geminiReply = message => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ message }) }] } }],
  usageMetadata: { promptTokenCount: 320, candidatesTokenCount: 60, totalTokenCount: 380 } });
const httpError = status => Object.assign(new Error('Request failed with status code ' + status), { response: { status } });

async function run({ jobs = [job()], check = { ok: true }, env = ENV, sendError = null, eventError = null, lastStage = 'Agendamento confirmado',
  channels = [{ external_id: 'testes_arte_bronze', config: {} }], gemini = () => geminiReply(AFTERCARE_TEXT),
  reserve = { allowed: true }, retryResult = { ok: true, status: 'retry', retry_at: at(10 * 60000) }, channelsError = null,
  catalog = [] } = {}) {
  const calls = [], finishes = [], releases = [], sends = [], events = [], checks = [], prompts = [], reserves = [],
    geminiReleases = [], retries = [];
  const request = async ({ url, method, body, headers }) => {
    const u = new URL(url), name = u.pathname.split('/').at(-1);
    calls.push({ name, method, search: decodeURIComponent(u.search), body, headers });
    if (name === 'magia_claim_appointment_messages') return jobs;
    if (name === 'magia_check_appointment_message') { checks.push(body); return check; }
    if (name === 'magia_finish_appointment_message') { finishes.push(body); return true; }
    if (name === 'magia_release_appointment_message') { releases.push(body); return true; }
    if (name === 'magia_retry_appointment_message') { retries.push(body); return retryResult; }
    if (name === 'magia_gemini_reserve') { reserves.push(body); return reserve; }
    if (name === 'magia_gemini_release') { geminiReleases.push(body); return true; }
    if (name === 'channels') { if (channelsError) throw new Error(channelsError); return channels; }
    if (name === 'tenant_service_catalog' && method === 'GET') return catalog;
    if (name === 'channel_events' && method === 'GET') return lastStage === null ? [] : [{ stage: lastStage }];
    if (name === 'channel_events' && method === 'POST') {
      if (eventError) throw new Error(eventError);
      events.push(body); return [{ id: 'event-1' }];
    }
    if (u.hostname === 'generativelanguage.googleapis.com') { prompts.push({ url, body, headers }); return gemini(body); }
    if (u.hostname === 'evo.test') {
      if (sendError) throw new Error(sendError);
      sends.push({ url, body, headers }); return { key: { id: 'wamid-1' } };
    }
    throw new Error('Unexpected ' + method + ' ' + url);
  };
  const result = await new AsyncFunction('$env', code).call({ helpers: { httpRequest: asN8n(request) } }, env);
  return { result: result.map(item => item.json), calls, finishes, releases, sends, events, checks, prompts, reserves, geminiReleases, retries };
}
const geminiInput = prompt => JSON.parse(prompt.body.contents[0].parts[0].text);

test('sem nada no prazo, a rodada faz só a reserva: nenhum Gemini, nenhum envio', async () => {
  const r = await run({ jobs: [] });
  assert.deepEqual(r.calls.map(call => call.name), ['magia_claim_appointment_messages']);
  assert.deepEqual(r.prompts, []);
  assert.deepEqual(r.result, []);
});

test('pós-atendimento: o Gemini escreve com o contexto fechado, uma chamada; confere, envia e registra o evento', async () => {
  const r = await run();
  assert.equal(r.prompts.length, 1, 'uma chamada ao Gemini por mensagem enviada');
  const prompt = r.prompts[0];
  assert.equal(prompt.url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
  assert.equal(prompt.headers['x-goog-api-key'], 'fake-gemini');
  assert.deepEqual(geminiInput(prompt), {
    kind: 'aftercare', voice: CONTEXT.voice, objective: CONTEXT.objective, facts: CONTEXT.facts, max_chars: 600, questions: 1,
    customer_first_name: 'Maria',
    appointment: { services: ['Máquina 360', 'Clareamento dos pelos'], date_label: dateLabel(YESTERDAY), date_short: dateShort(YESTERDAY),
      time: timeLabel(YESTERDAY), relative_day: 'ontem' },
  });
  const instructions = prompt.body.system_instruction.parts[0].text;
  assert.doesNotMatch(instructions, /Thaís|Arte Bronze|bronze/i, 'as instruções do CORE não têm nada do tenant');
  assert.deepEqual(prompt.body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
  assert.equal(prompt.body.generationConfig.responseMimeType, 'application/json');
  assert.deepEqual(prompt.body.generationConfig.responseSchema.required, ['message']);
  assert.equal(r.reserves.length, 1);
  assert.equal(r.reserves[0].p_tenant_id, 'tenant-a');
  assert.equal(r.reserves[0].p_daily_limit, 80);
  assert.equal(r.reserves[0].p_model, 'gemini-2.5-flash');

  assert.equal(r.sends.length, 1);
  assert.equal(r.sends[0].url, 'https://evo.test/message/sendText/testes_arte_bronze');
  assert.deepEqual(r.sends[0].body, { number: '5521988887777', text: AFTERCARE_TEXT });
  const names = r.calls.map(call => call.name);
  assert.ok(names.indexOf('magia_gemini_reserve') < names.indexOf('gemini-2.5-flash:generateContent'), 'reserva a cota antes de chamar');
  assert.equal(names.indexOf('magia_check_appointment_message'), names.indexOf('testes_arte_bronze') - 1, 'confere logo antes de enviar');
  assert.ok(names.indexOf('gemini-2.5-flash:generateContent') < names.indexOf('magia_check_appointment_message'));
  assert.deepEqual(r.events, [{
    tenant_id: 'tenant-a', tenant_slug: 'arte_bronze', channel_type: 'whatsapp', external_conversation_id: '5521988887777@s.whatsapp.net',
    external_message_id: 'wamid-1', direction: 'outbound', sender_type: 'assistant', contact_name: 'Maria Souza', message_text: AFTERCARE_TEXT,
    service: 'appointment_aftercare', stage: 'Agendamento confirmado', handoff: false, ai_provider: 'gemini', ai_model: 'gemini-2.5-flash',
    ai_usage: { promptTokenCount: 320, candidatesTokenCount: 60, totalTokenCount: 380 }, delivery_status: 'sent',
    raw_payload: { appointment_message: { job_id: 'job-1', kind: 'aftercare', appointment_id: 'appt-1', slot_at: YESTERDAY, attempt: 1 } },
  }]);
  assert.deepEqual(r.finishes, [{ p_job: 'job-1', p_lease: 'lease-1', p_status: 'sent', p_event: 'event-1', p_error: '' }]);
  assert.deepEqual(r.retries, []);
  assert.deepEqual(r.result, [{ id: 'job-1', kind: 'aftercare', status: 'sent' }]);
});

test('modelo: o do tenant; sem ele, GEMINI_MODEL; sem os dois, o padrão do motor; gemini-3 usa raciocínio baixo', async () => {
  const fromEnv = await run({ jobs: [job({ message_context: { ...CONTEXT, ai_model: null } })], env: { ...ENV, GEMINI_MODEL: 'gemini-3.6-flash' } });
  assert.match(fromEnv.prompts[0].url, /models\/gemini-3\.6-flash:generateContent$/);
  assert.deepEqual(fromEnv.prompts[0].body.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
  assert.equal(fromEnv.prompts[0].body.generationConfig.maxOutputTokens, 2048, 'o raciocínio conta no limite de saída');
  assert.equal(fromEnv.events[0].ai_model, 'gemini-3.6-flash');
  const fallback = await run({ jobs: [job({ message_context: { ...CONTEXT, ai_model: null } })] });
  assert.match(fallback.prompts[0].url, /models\/gemini-2\.5-flash-lite:generateContent$/);
});

test('o evento mantém o estágio atual da conversa (o card não muda de coluna) e lê só a conversa do tenant', async () => {
  const r = await run({ lastStage: 'Atendimento humano' });
  assert.equal(r.events[0].stage, 'Atendimento humano');
  const read = r.calls.find(call => call.name === 'channel_events' && call.method === 'GET');
  assert.match(read.search, /tenant_id=eq\.tenant-a/);
  assert.match(read.search, /external_conversation_id=eq\.5521988887777@s\.whatsapp\.net/);
  const empty = await run({ lastStage: null });
  assert.equal(empty.events[0].stage, null);
});

test('contexto: sem nome, o Gemini não recebe nome; sem serviços, vale o título; sem voz nem limite, os padrões', async () => {
  const r = await run({ jobs: [job({ contact_name: '', services: [], message_context: { ...CONTEXT, voice: '', max_chars: null, questions: null } })],
    gemini: () => geminiReply('Oi! Lembre de evitar banho quente por 2 dias. Como ficou?') });
  const input = geminiInput(r.prompts[0]);
  assert.equal(input.customer_first_name, null);
  assert.deepEqual(input.appointment.services, ['Máquina 360']);
  assert.equal(input.voice, null);
  assert.equal(input.max_chars, 600);
  assert.equal(input.questions, null);
  assert.equal(r.sends.length, 1);
  const old = await run({ jobs: [job({ starts_at: at(-48 * HOUR), slot_at: at(-48 * HOUR) })] });
  assert.equal(geminiInput(old.prompts[0]).appointment.relative_day, null, 'anteontem não tem dia relativo');
});

// Fato que só vale quando o serviço feito leva a um item ativo do catálogo do tenant (a manutenção daquele serviço).
const CARE = 'Depois: evitar banho quente por 2 dias.';
const MAINTENANCE = { text: 'Manutenção: retorno de 3 a 15 dias depois da sessão.',
  if_active_for_service: { maquina_360: 'manutencao_maquina_360', maquina_express: 'manutencao' } };
const MAINTENANCE_CONTEXT = { ...CONTEXT, facts: [CARE, MAINTENANCE] };
// Como em 11/12/2026, depois do fim da Black: a manutenção da Máquina 360 desativada, a da Express ativa.
const CATALOG = [
  { external_id: 'maquina_360', name: 'Máquina 360', active: true },
  { external_id: 'maquina_express', name: 'Máquina Express', active: true },
  { external_id: 'clareamento_pelos', name: 'Clareamento dos pelos', active: true },
  { external_id: 'manutencao_maquina_360', name: 'Manutenção Máquina 360', active: false },
  { external_id: 'manutencao', name: 'Manutenção Máquina Express', active: true },
];
const CARE_ONLY_TEXT = 'Oi, Maria! Como ficou seu bronze? ☀️ Lembre de evitar banho quente por 2 dias 🤎 Beijo, Thaís';

test('pós-atendimento não convida para manutenção desativada: o fato só vai ao Gemini com o item ativo no catálogo', async () => {
  // Máquina 360 com a manutenção desativada: o Gemini não recebe o fato, e um texto com o prazo dela não sai.
  const off = await run({ jobs: [job({ message_context: MAINTENANCE_CONTEXT })], catalog: CATALOG,
    gemini: () => geminiReply(CARE_ONLY_TEXT) });
  assert.deepEqual(geminiInput(off.prompts[0]).facts, [CARE]);
  assert.equal(off.sends.length, 1);
  const read = off.calls.find(call => call.name === 'tenant_service_catalog');
  assert.match(read.search, /tenant_id=eq\.tenant-a/, 'só o catálogo do tenant');
  // Data fixa (09/12, 10:00 em São Paulo), para que nem o dia nem a hora tragam o 3 ou o 15.
  const fixed = '2026-12-09T13:00:00.000Z';
  const invented = await run({ jobs: [job({ starts_at: fixed, slot_at: fixed, message_context: MAINTENANCE_CONTEXT })], catalog: CATALOG });
  assert.equal(invented.sends.length, 0);
  assert.match(invented.retries[0].p_error, /^audit:unknown_number:3 \| /);

  // A mesma Máquina 360 com a manutenção ativa: o fato vai, na ordem configurada.
  const activeCatalog = CATALOG.map(row => row.external_id === 'manutencao_maquina_360' ? { ...row, active: true } : row);
  const on = await run({ jobs: [job({ message_context: MAINTENANCE_CONTEXT })], catalog: activeCatalog });
  assert.deepEqual(geminiInput(on.prompts[0]).facts, [CARE, MAINTENANCE.text]);
  assert.equal(on.sends.length, 1);

  // Máquina Express, escrita com outra caixa e sem acento: a manutenção dela está ativa.
  const express = await run({ jobs: [job({ services: ['maquina EXPRESS'], message_context: MAINTENANCE_CONTEXT })], catalog: CATALOG });
  assert.deepEqual(geminiInput(express.prompts[0]).facts, [CARE, MAINTENANCE.text]);

  // Serviço sem manutenção, serviço fora do catálogo ou catálogo vazio: o fato não vai.
  for (const [services, catalog] of [[['Clareamento dos pelos'], CATALOG], [['Bronze de praia'], CATALOG], [['Máquina 360'], []]]) {
    const r = await run({ jobs: [job({ services, message_context: MAINTENANCE_CONTEXT })], catalog, gemini: () => geminiReply(CARE_ONLY_TEXT) });
    assert.deepEqual(geminiInput(r.prompts[0]).facts, [CARE], services.join());
  }

  // Sem fato condicionado, o catálogo não é consultado.
  const plain = await run({ catalog: CATALOG });
  assert.equal(plain.calls.some(call => call.name === 'tenant_service_catalog'), false);
});

test('auditoria reprova e nada sai: vai para nova tentativa com o motivo, sem frase pronta', async () => {
  const weekdays = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const otherDay = weekdays.find(day => !dateLabel(YESTERDAY).startsWith(day));
  const cases = [
    ['Como foi? A manutenção sai por R$ 90,00.', 'audit:money'],
    ['Como foi? A manutenção sai por 90 reais.', 'audit:money'],
    // 120 não pode ser hora, minuto, dia nem mês: o horário do agendamento de ontem (agora - 24 h) entra nos números
    // conhecidos, e com "20 dias" o teste falhava entre 20h e 20h59 ou no minuto 20.
    ['Como foi? Volte em 120 dias para a manutenção.', 'audit:unknown_number:120'],
    ['Como foi sua sessão de ' + otherDay + '?', 'audit:date_word:' + otherDay.split('-')[0].normalize('NFD').replace(/[̀-ͯ]/g, '')],
    ['Como ficou o bronze que você fez hoje?', 'audit:relative_day:hoje'],
    ['Como foi? Veja os cuidados em https://exemplo.com/cuidados', 'audit:link'],
    ['Como foi? Me chama no @artebronze', 'audit:link'],
    ['Como foi? [ACAO:agendar]', 'audit:marker'],
    ['Como foi? ' + 'a'.repeat(600), 'audit:too_long'],
    ['Oi! Lembre de evitar banho quente por 2 dias.', 'audit:questions:0'],
    ['Como foi? Gostou?', 'audit:questions:2'],
    ['   ', 'audit:empty'],
  ];
  for (const [message, reason] of cases) {
    const r = await run({ gemini: () => geminiReply(message) });
    assert.equal(r.sends.length, 0, message);
    assert.equal(r.checks.length, 0, message);
    assert.deepEqual(r.finishes, [], message);
    assert.equal(r.retries.length, 1, message);
    assert.equal(r.retries[0].p_job, 'job-1');
    assert.equal(r.retries[0].p_lease, 'lease-1');
    assert.equal(r.retries[0].p_error.split(' | ')[0], reason, message);
    assert.deepEqual(r.result, [{ id: 'job-1', kind: 'aftercare', status: 'retry', reason }], message);
  }
});

test('auditoria aceita números, datas e links que estão no contexto', async () => {
  const text = 'Oi, Maria! Como foi seu bronze ' + dateLabel(YESTERDAY) + ', às ' + timeLabel(YESTERDAY) + ' (' + dateShort(YESTERDAY)
    + ')? Evite banho quente por 2 dias; a manutenção é de 3 a 15 dias.';
  const r = await run({ gemini: () => geminiReply(text) });
  assert.equal(r.sends[0]?.body.text, text);
  const withLink = await run({ jobs: [job({ message_context: { ...CONTEXT, facts: [...CONTEXT.facts, 'Instagram: @artebronze'] } })],
    gemini: () => geminiReply('Como foi? Me acompanha no @artebronze') });
  assert.equal(withLink.sends.length, 1);
});

test('auditoria: nome de serviço deformado reprova; o nome exato, o plural e palavras parecidas passam', async () => {
  const intensification = job({ services: ['Intensificação'] });
  const cases = [
    ['Como ficou sua Intensificación?', 'audit:service_name:intensificación'],
    ['Como ficou sua Intensificacao?', 'audit:service_name:intensificacao'],
    ['Como ficou o clareamiento?', 'audit:service_name:clareamiento', job()],
  ];
  for (const [message, reason, item = intensification] of cases) {
    const r = await run({ jobs: [item], gemini: () => geminiReply(message) });
    assert.equal(r.sends.length, 0, message);
    assert.equal(r.retries[0]?.p_error.split(' | ')[0], reason, message);
  }
  for (const [message, item] of [['Como ficou sua Intensificação? Ela ajuda a intensificar o bronze.', intensification],
    ['Como ficaram os clareamentos dos pelos?', job()]]) {
    const r = await run({ jobs: [item], gemini: () => geminiReply(message) });
    assert.equal(r.sends[0]?.body.text, message);
  }
  const r = await run({ gemini: () => geminiReply('Como foi?') });
  assert.match(r.prompts[0].body.system_instruction.parts[0].text, /nomes dos serviços exatamente como/);
});

test('falha do Gemini: nada sai e vai para nova tentativa com o motivo; a reserva de cota é devolvida com o desfecho', async () => {
  const cases = [
    [() => ({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }), 'gemini:finish_SAFETY', 'success'],
    [() => { throw httpError(503); }, 'gemini:http_503', 'upstream_server'],
    [() => { throw httpError(429); }, 'gemini:http_429', 'rate_limit'],
    [() => { throw new Error('socket hang up'); }, 'gemini:request_failed', 'network_or_timeout'],
    [() => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'não é json' }] } }] }), 'gemini:invalid_json', 'success'],
  ];
  for (const [gemini, reason, outcome] of cases) {
    const r = await run({ gemini, env: { ...ENV, ...DISTRIBUTED } });
    assert.equal(r.sends.length, 0, reason);
    assert.deepEqual(r.finishes, [], reason);
    assert.equal(r.retries[0]?.p_error, reason, reason);
    assert.equal(r.reserves[0].p_scope, 'noria');
    assert.deepEqual(r.geminiReleases.map(item => item.p_outcome), [outcome], reason);
  }
});

test('usa a chave do Gemini do cliente, mesmo sem a geral; a de outro cliente nunca', async () => {
  const own = await run({ env: { ...ENV, GEMINI_API_KEY: '', GEMINI_API_KEY_ARTE_BRONZE: 'da-arte' } });
  assert.deepEqual(own.prompts.map(prompt => prompt.headers['x-goog-api-key']), ['da-arte']);
  const other = await run({ env: { ...ENV, GEMINI_API_KEY_RHARO: 'do-rharo' } });
  assert.deepEqual(other.prompts.map(prompt => prompt.headers['x-goog-api-key']), ['fake-gemini']);
});

test('cota recusada ou Gemini sem chave: não chama o Gemini e vai para nova tentativa', async () => {
  const quota = await run({ reserve: { allowed: false, reason: 'tenant_daily_limit' } });
  assert.deepEqual(quota.prompts, []);
  assert.equal(quota.retries[0].p_error, 'GEMINI_QUOTA_DEFERRED:tenant_daily_limit');
  const noKey = await run({ env: { ...ENV, GEMINI_API_KEY: '' } });
  assert.deepEqual(noKey.prompts, []);
  assert.deepEqual(noKey.reserves, []);
  assert.equal(noKey.retries[0].p_error, 'gemini:not_configured');
  const badModel = await run({ jobs: [job({ message_context: { ...CONTEXT, ai_model: 'gpt-4' } })] });
  assert.deepEqual(badModel.prompts, []);
  assert.equal(badModel.retries[0].p_error, 'gemini:not_configured');
});

test('a quinta falha volta como falha da RPC e a rodada registra o desfecho', async () => {
  const r = await run({ gemini: () => { throw httpError(500); }, retryResult: { ok: true, status: 'failed' } });
  assert.deepEqual(r.result, [{ id: 'job-1', kind: 'aftercare', status: 'failed', reason: 'gemini:http_500' }]);
});

test('configuração inválida falha na hora, sem chamar o Gemini', async () => {
  const cases = [
    [job({ message_context: { ...CONTEXT, objective: '  ' } }), 'config_invalid:objective'],
    [job({ message_context: { ...CONTEXT, max_chars: 5000 } }), 'config_invalid:max_chars'],
    [job({ message_context: { ...CONTEXT, max_chars: 'curta' } }), 'config_invalid:max_chars'],
    [job({ message_context: { ...CONTEXT, questions: 'uma' } }), 'config_invalid:questions'],
    [job({ message_context: null }), 'config_invalid:objective'],
    [job({ kind: 'birthday' }), 'config_invalid:kind'],
    [job({ message_context: { ...CONTEXT, facts: [{ text: 'Manutenção de 3 a 15 dias.' }] } }), 'config_invalid:facts'],
    [job({ message_context: { ...CONTEXT, facts: [{ ...MAINTENANCE, text: ' ' }] } }), 'config_invalid:facts'],
    [job({ message_context: { ...CONTEXT, facts: [{ ...MAINTENANCE, if_active_for_service: { maquina_360: '' } }] } }), 'config_invalid:facts'],
    [job({ message_context: { ...CONTEXT, facts: [{ ...MAINTENANCE, if_active_for_service: { 'a,b)': 'manutencao' } }] } }), 'config_invalid:facts'],
    [job({ message_context: { ...CONTEXT, facts: [{ ...MAINTENANCE, if_active_for_service: ['manutencao'] }] } }), 'config_invalid:facts'],
  ];
  for (const [item, reason] of cases) {
    const r = await run({ jobs: [item], catalog: CATALOG });
    assert.equal(r.calls.some(call => call.name === 'tenant_service_catalog' || call.name === 'channels'), false, reason);
    assert.deepEqual(r.prompts, [], reason);
    assert.equal(r.sends.length, 0, reason);
    assert.deepEqual(r.retries, [], reason);
    assert.deepEqual(r.finishes.map(row => [row.p_status, row.p_error]), [['failed', reason]], reason);
  }
});

test('a conferência recusa depois do Gemini: encerra como cancelado com o motivo, sem enviar', async () => {
  for (const reason of ['not_eligible', 'rescheduled', 'disabled', 'opted_out', 'expired', 'lease_lost']) {
    const r = await run({ check: { ok: false, reason } });
    assert.equal(r.sends.length, 0);
    assert.deepEqual(r.finishes.map(item => [item.p_status, item.p_error]), [['cancelled', reason]]);
  }
});

test('o silêncio começou entre a reserva e o envio: devolve à fila, sem enviar nem encerrar', async () => {
  const r = await run({ check: { ok: false, reason: 'quiet_hours' } });
  assert.equal(r.sends.length, 0);
  assert.deepEqual(r.finishes, []);
  assert.deepEqual(r.releases, [{ p_job: 'job-1', p_lease: 'lease-1' }]);
  assert.deepEqual(r.result, [{ id: 'job-1', kind: 'aftercare', status: 'deferred', reason: 'quiet_hours' }]);
});

test('isolamento: sem credenciais do tenant ou sem o canal da instância dele, falha sem chamar o Gemini nem enviar', async () => {
  const noCreds = await run({ env: { ...ENV, EVOLUTION_API_KEY_ARTE_BRONZE: '' } });
  assert.equal(noCreds.sends.length, 0);
  assert.deepEqual(noCreds.prompts, []);
  assert.deepEqual(noCreds.finishes.map(row => [row.p_status, row.p_error]), [['failed', 'config_invalid:evolution_credentials']]);
  const otherChannel = await run({ channels: [{ external_id: 'outra_instancia', config: {} }] });
  assert.equal(otherChannel.sends.length, 0);
  assert.deepEqual(otherChannel.prompts, []);
  assert.deepEqual(otherChannel.finishes.map(row => [row.p_status, row.p_error]), [['failed', 'config_invalid:channel_mismatch']]);
  const read = otherChannel.calls.find(call => call.name === 'channels');
  assert.match(read.search, /tenant_id=eq\.tenant-a/);
});

test('erro inesperado antes do envio vai para nova tentativa; depois do envio, incerto e nunca reenvia', async () => {
  const before = await run({ channelsError: 'connection reset' });
  assert.equal(before.sends.length, 0);
  assert.deepEqual(before.finishes, []);
  assert.equal(before.retries[0].p_error, 'error:connection reset');
  const sendFail = await run({ sendError: 'socket hang up' });
  assert.equal(sendFail.finishes[0].p_status, 'uncertain');
  assert.deepEqual(sendFail.retries, []);
  const eventFail = await run({ eventError: 'insert failed' });
  assert.equal(eventFail.sends.length, 1);
  assert.equal(eventFail.finishes[0].p_status, 'uncertain');
  assert.match(eventFail.finishes[0].p_error, /^sent_event_not_recorded:wamid-1:/);
});

test('lembrete: mesmo caminho, com o dia relativo "amanhã" e o serviço do lembrete no evento', async () => {
  const tomorrow = at(24 * HOUR);
  const text = 'Oi, Maria! Passando para lembrar do seu horário amanhã, às ' + timeLabel(tomorrow) + ': Máquina 360. Posso confirmar sua presença?';
  const reminder = job({ kind: 'reminder', starts_at: tomorrow, slot_at: tomorrow, ends_at: null, services: ['Máquina 360'],
    message_context: { ...CONTEXT, objective: 'Confirmar a presença, com o dia, a hora e o serviço.', facts: ['Vir de banho tomado.'] } });
  const r = await run({ jobs: [reminder], gemini: () => geminiReply(text) });
  assert.equal(geminiInput(r.prompts[0]).appointment.relative_day, 'amanhã');
  assert.equal(geminiInput(r.prompts[0]).kind, 'reminder');
  assert.equal(r.sends[0].body.text, text);
  assert.equal(r.events[0].service, 'appointment_reminder');
  assert.equal(r.events[0].raw_payload.appointment_message.kind, 'reminder');
  assert.deepEqual(r.result, [{ id: 'job-1', kind: 'reminder', status: 'sent' }]);
  const wrongDay = await run({ jobs: [reminder], gemini: () => geminiReply(text.replace('amanhã', 'hoje')) });
  assert.equal(wrongDay.sends.length, 0);
  assert.equal(wrongDay.retries[0].p_error.split(' | ')[0], 'audit:relative_day:hoje');
});

test('uma falha não derruba a rodada: os demais itens seguem', async () => {
  const r = await run({ jobs: [job({ job_id: 'bad', message_context: { ...CONTEXT, objective: '' } }), job({ job_id: 'good', lease_token: 'lease-2' })] });
  assert.deepEqual(r.result.map(item => [item.id, item.status]), [['bad', 'failed'], ['good', 'sent']]);
});
