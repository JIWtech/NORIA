'use strict';
// Regressões achadas na simulação do I&C Salon com o Gemini real (01/12/2026, scripts/simulador --tenant ic_salon):
// 1. "Oi, boa tarde!" às 10h35: o redator repetia o cumprimento do cliente; o revisor reprovava (fact_mismatch) até esgotar.
// 2. "Pode ser sexta às 15h, meu nome é Ana Paula Lima": o redator calculou sexta = 05/12 (era 04/12), pediu de novo o
//    nome completo, e o revisor tratou "a equipe ainda vai confirmar o horário" (frase exigida pelo prompt) como registro.
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readSource, declarations } = require('./lib/core_test_harness.cjs');
const { wrapSalonEngine } = require('../clients/ic_saloon/conversation_adapter.cjs');
const { TENANT_PROFILES } = require('../clients/ic_saloon/tenant_profiles.cjs');

const engine = readSource('clients/ic_saloon/salon_engine.js');

function dateContextAt(iso) {
  const ctx = {};
  vm.runInNewContext(declarations(engine, ['settingsFor', 'tenantTimeZone', 'localGreeting', 'buildDateContext']), ctx);
  return ctx.buildDateContext({ settings: { timezone: 'America/Sao_Paulo', settings: {} } }, new Date(iso));
}

test('o redator recebe os próximos dias com o dia da semana e a data ISO de cada um', () => {
  // 01/12/2026 é terça-feira; a próxima sexta é 04/12.
  const date = dateContextAt('2026-12-01T13:35:00Z');
  assert.equal(date.today, '2026-12-01');
  assert.equal(date.nextDays.length, 14);
  assert.equal(date.nextDays[0], '2026-12-01 (terça-feira)');
  assert.ok(date.nextDays.includes('2026-12-04 (sexta-feira)'));
  assert.ok(date.nextDays.includes('2026-12-05 (sábado)'));
});

// Gemini real (01/12): mesmo com a lista, "sábado" virou 2026-12-06 (domingo). O mapa direto dispensa a conta.
test('o redator recebe a próxima data de cada dia da semana, a partir de amanhã', () => {
  const date = dateContextAt('2026-12-01T13:35:00Z'); // terça
  assert.equal(date.weekdayDates.length, 7);
  assert.ok(date.weekdayDates.includes('sábado = 2026-12-05'));
  assert.ok(date.weekdayDates.includes('sexta-feira = 2026-12-04'));
  assert.ok(date.weekdayDates.includes('terça-feira = 2026-12-08'));
  const start = engine.indexOf('DATA/HORA OFICIAL');
  assert.match(engine.slice(start, engine.indexOf('ESTADO OPERACIONAL', start)), /dateContext\.weekdayDates/);
});

test('o cumprimento certo vem da hora local do tenant (bom dia antes das 12h, boa tarde até 18h, boa noite depois)', () => {
  assert.equal(dateContextAt('2026-12-01T13:35:00Z').greeting, 'bom dia'); // 10h35 em São Paulo
  assert.equal(dateContextAt('2026-12-01T15:00:00Z').greeting, 'boa tarde'); // 12h00
  assert.equal(dateContextAt('2026-12-01T20:59:00Z').greeting, 'boa tarde'); // 17h59
  assert.equal(dateContextAt('2026-12-01T21:00:00Z').greeting, 'boa noite'); // 18h00
  assert.equal(dateContextAt('2026-12-02T02:30:00Z').greeting, 'boa noite'); // 23h30
});

test('o prompt do redator traz os próximos dias e o cumprimento da hora local, valendo mesmo se o cliente usar outro', () => {
  const start = engine.indexOf('DATA/HORA OFICIAL');
  const block = engine.slice(start, engine.indexOf('ESTADO OPERACIONAL', start));
  assert.match(block, /dateContext\.nextDays/);
  assert.match(block, /dateContext\.greeting/);
  assert.match(block, /mesmo que a pessoa tenha usado outro/);
});

// Adaptador real com um motor mínimo, para ler as instruções que vão ao revisor e ao redator.
const tenant = '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
const chat = '5511000000000@s.whatsapp.net';
const core = [
  'const NORIA_NODE_PHASE = $json.noria_engine_phase;',
  'const helpers = this.helpers;',
  'for (const options of $json.calls) await helpers.httpRequest(options);',
  'return await helpers.httpRequest($json.modelRequest);',
].join('\n');
const base = 'https://db.test';
const calls = [
  { method: 'GET', url: base + '/rest/v1/tenant_settings?select=*&tenant_id=eq.' + tenant },
  { method: 'GET', url: base + '/rest/v1/channel_events?select=*&tenant_slug=eq.ic_salon&channel_type=eq.whatsapp'
    + '&external_conversation_id=eq.' + encodeURIComponent(chat) + '&created_at=gt.2026-11-10T00%3A00%3A00Z&limit=50' },
];
const execute = Object.getPrototypeOf(async function () {}).constructor('$json', '$env', wrapSalonEngine(core, TENANT_PROFILES.ic_salon));
const reply = text => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] });

async function capture({ draftText = 'Para qual dia e horário você prefere?', customer = 'Quero marcar uma escova' } = {}) {
  const seen = { reviewer: '', draft: '', auditor: null };
  const input = { tenant_id: tenant, tenant_slug: 'ic_salon', instance: 'ic_saloon', remoteJid: chat, noria_engine_phase: 'single', calls,
    modelRequest: { method: 'POST', url: 'https://generativelanguage.googleapis.com/v1beta/models/m:generateContent', body: {
      system_instruction: { parts: [{ text: 'AGENDAMENTOS CONHECIDOS PELO SISTEMA\nREGRAS OPERACIONAIS CURTAS' }] },
      contents: [{ role: 'user', parts: [{ text: customer }] }] } } };
  // Só as instruções enviadas interessam aqui; o desfecho do turno com respostas falsas não é verificado.
  await execute.call({ helpers: { async httpRequest(options) {
    const url = String(options.url);
    if (url.includes('/rest/v1/tenant_settings')) return [{ settings: { appointment_request: { review_handoff_template: 'A equipe confere.' } } }];
    if (url.includes('/rest/v1/tenant_service_catalog')) return [{ tenant_id: tenant, active: true, external_id: 'escova', name: 'Escova', price: 50 }];
    if (url.includes('/rest/v1/')) return [];
    const system = options.body.system_instruction.parts[0].text;
    if (system.startsWith('Valide a resposta do salão')) {
      seen.reviewer = system;
      seen.calendar = JSON.parse(options.body.contents[0].parts[0].text).calendar;
      return reply(JSON.stringify({ allowed: true, evidence_id: '', existing_acknowledged: true, deposit_acknowledged: true, remove_suffix: '', remove_prefix: '',
        claims_registration: false, claims_availability: false, price_unrequested: false, wrong_contact_name: false, recipient_assumed: false,
        claims_cancellation: false, shares_payment_or_contact: false, style_violation: false, name_implausible: false, fact_mismatch: false,
        closed_day: false, skipped_registration: false, wants_service_list: false, slot_stated: false, price_request_quote: '', first_visit_stated: false, booking_in_progress: true }));
    }
    if (system.startsWith('Você é um auditor de mensagens')) {
      seen.auditor = options.body;
      return reply(JSON.stringify({ complete: true, segments: [{ kind: 'non_price', text: draftText }], price_requested: false, price_request_quote: '' }));
    }
    seen.draft = system;
    return reply(draftText);
  } } }, input, { SUPABASE_URL: 'https://db.test' }).catch(error => { seen.error = error; });
  return seen;
}

test('revisor: antes do registro, "a equipe ainda vai confirmar o horário" com a pergunta pelo dado que falta não é registro', async () => {
  const { reviewer } = await capture();
  assert.match(reviewer, /Antes de existir pedido, dizer que a equipe ainda vai confirmar o horário/);
  assert.match(reviewer, /use claims_registration=false/);
});

test('revisor: pedir de novo nome, serviço, dia ou horário já informados conta como skipped_registration', async () => {
  const { reviewer } = await capture();
  const rule = reviewer.slice(reviewer.indexOf('Em skipped_registration'));
  assert.match(rule.slice(0, 700), /pede de novo um dado que já foi informado/);
});

test('redator: nome com sobrenome já é nome completo e não é pedido de novo', async () => {
  const { draft } = await capture();
  assert.match(draft, /Nome com pelo menos um sobrenome já é nome completo/);
});

// Gemini real (01/12): "fique tranquila", "a cliente", "ficar linda" e a duração da progressiva sem ninguém perguntar.
test('redator: tratamento sem flexão de gênero com exemplos concretos e sem duração não pedida', async () => {
  const { draft } = await capture();
  assert.match(draft, /Sem flexão de gênero para a pessoa atendida/);
  assert.match(draft, /“querida”, “linda”, “tranquila” ou “cliente” com artigo feminino/);
  assert.match(draft, /Não cite a duração do serviço se a pessoa não perguntou/);
});

test('revisor e reescrita recebem o cumprimento correto da hora local nos fatos do calendário', async () => {
  const seen = await capture();
  assert.match(seen.reviewer, /cumprimenta com bom dia, boa tarde ou boa noite diferente de calendar\.cumprimento/);
  assert.ok(['bom dia', 'boa tarde', 'boa noite'].includes(seen.calendar?.cumprimento), JSON.stringify(seen.calendar));
});

test('revisor: flexão de gênero para quem não se identificou é style_violation', async () => {
  const { reviewer } = await capture();
  const rule = reviewer.slice(reviewer.indexOf('Em style_violation'));
  assert.match(rule.slice(0, 1600), /trata a pessoa atendida no feminino ou no masculino sem que ela tenha se identificado/);
});

// Gemini real (01/12): "Bom dia! O pé e mão tradicional custa R$ 57,00" voltou com o trecho de preço sem amount_cents e
// price_type; a guarda reprovou um preço correto e o turno foi de 3 para 6 chamadas.
test('auditor de preço: todo trecho traz service_id, price_type, amount_cents e contextual_match (obrigatórios no esquema)', async () => {
  const { auditor } = await capture({ draftText: 'A escova custa a partir de R$ 50,00 no Pix ou em dinheiro.', customer: 'Quanto custa a escova?' });
  assert.ok(auditor, 'o auditor de preço foi chamado');
  const segment = auditor.generationConfig.responseSchema.properties.segments.items;
  for (const field of ['text', 'kind', 'service_id', 'price_type', 'amount_cents', 'contextual_match']) assert.ok(segment.required.includes(field), field);
  assert.match(auditor.system_instruction.parts[0].text, /Em trechos non_price e reject, use service_id e price_type vazios, amount_cents 0 e contextual_match false/);
});

// Gemini real (01/12): "o primeiro agendamento não exige sinal; após falta, sinal de 50% via Pix" foi reprovado como preço.
test('auditor de preço: sinal só em porcentagem, sem valor em reais, não é preço', async () => {
  const { auditor } = await capture({ draftText: 'O primeiro agendamento não exige sinal; após uma falta, o salão pede sinal de 50% via Pix.', customer: 'Precisa pagar sinal?' });
  const prompt = auditor.system_instruction.parts[0].text;
  assert.match(prompt, /sinal com valor em reais/);
  assert.match(prompt, /Sinal descrito só em porcentagem, sem valor em reais \(como “sinal de 50% via Pix”\), é non_price/);
});
