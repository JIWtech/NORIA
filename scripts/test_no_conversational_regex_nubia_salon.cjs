'use strict';
// A interpretação da fala do cliente e da resposta da IA é do Gemini, num campo estruturado (Núbia e I&C Salon).
// Cada teste abaixo falhava enquanto a decisão vinha de regex ou lista de palavras e passa quando vem do campo/tag do Gemini.
// Roda sobre as FONTES: n8n/sources/noria_core.js (Núbia, caminho comum) e n8n/sources/salon/salon_engine.js (Salon).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const SOURCES = {
  core: path.join(ROOT, 'n8n/sources/noria_core.js'),
  salon: path.join(ROOT, 'n8n/sources/salon/salon_engine.js'),
};
const read = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

function between(code, start, end) {
  const i = code.indexOf(start);
  assert.ok(i >= 0, 'trecho ausente: ' + start);
  const j = code.indexOf(end, i + start.length);
  assert.ok(j > i, 'fim ausente: ' + end);
  return code.slice(i, j);
}

// ---- Carrega funções internas do motor (mesmo gancho de test_booking_authorization.cjs) -------------------------------------
async function loadEngine(file, names, { turnText = 'Como funciona?', settings = {} } = {}) {
  const code = read(file);
  const hook = /try \{\n\s*const turnResult = await runTurn\(\);/.exec(code);
  assert.ok(hook, 'gancho do runTurn ausente');
  const exposed = names.join(',');
  const engine = await new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', code.replace(hook[0],
    `geminiTenantBudget={tenant_id:'tenant',daily_limit:100};turn={token:'token',boundary_id:'session',messages:[{event_id:'now',text:${JSON.stringify(turnText)},received_at:'2026-10-23T22:01:00-03:00'}]};return {${exposed}};\n` + hook[0]))
    .call({ helpers: { httpRequest: async () => { throw new Error('rede proibida'); } } },
      { tenant_slug: 'fixture', tenant_id: 'tenant', text: turnText },
      { GEMINI_API_KEY: 'fixture', GEMINI_ENABLED: 'true', SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture' }, {}, () => ({}));
  return engine;
}

const CONTEXT = {
  tenant: { id: 'tenant', slug: 'fixture', name: 'Fixture' },
  settings: { settings: { system_prompt: 'Fixture', prompt_revision: 'fixture', ai_model: 'gemini-3.5-flash-lite' } },
};
const CATALOG = { matches: [{ external_id: 'comfort', name: 'Comfort', price: 179.99, active: true }] };
const STATE = { customer_name: '', service_id: '', date: '', time: '', unit_id: '', unit_evidence: '',
  name_evidence: '', service_evidence: '', date_evidence: '', time_evidence: '' };
const ASSERTIONS = { states_address: false, memory_excuse: false, claims_booking_or_payment_done: false };
const reply = (overrides = {}) => ({ action: 'reply', reply: 'Claro, posso ajudar.', message_keys: [], price_claims: [], state: { ...STATE },
  reference_intent: 'none', reply_assertions: { ...ASSERTIONS }, ...overrides });

// ======================================================================================================================
// Núbia: caminho grounded (canonical_v2) em noria_core.js
// ======================================================================================================================
test('[nubia] esquema grounded pede reference_intent e reply_assertions ao Gemini (mesma chamada, sem chamada nova)', async () => {
  const { groundingResponseSchema } = await loadEngine(SOURCES.core, ['groundingResponseSchema']);
  const schema = groundingResponseSchema(CONTEXT, CATALOG);
  assert.deepEqual(schema.properties.reference_intent.enum, ['none', 'recall', 'other_contact', 'change_booking']);
  assert.deepEqual(Object.keys(schema.properties.reply_assertions.properties).sort(), ['claims_booking_or_payment_done', 'memory_excuse', 'states_address']);
  assert.ok(schema.required.includes('reference_intent') && schema.required.includes('reply_assertions'));
  assert.deepEqual(schema.properties.reply_assertions.required.slice().sort(), ['claims_booking_or_payment_done', 'memory_excuse', 'states_address']);
});

test('[nubia] recall: quem decide é o campo reference_intent, não o regex da fala do cliente', async () => {
  const { groundingValidateResponse } = await loadEngine(SOURCES.core, ['groundingValidateResponse'], { turnText: 'ok, pode ser' });
  const recall = groundingValidateResponse(reply({ action: 'recall_previous', reply: '', reference_intent: 'recall' }), CONTEXT, [], CATALOG, { rows: [] });
  assert.equal(recall.recallRequested, true);
  const wrong = groundingValidateResponse(reply({ action: 'recall_previous', reply: '', reference_intent: 'none' }), CONTEXT, [], CATALOG, { rows: [] });
  assert.match(wrong.text, /HUMANO_SOLICITADO/, 'recall sem reference_intent=recall vai à equipe');
});

test('[nubia] alterar/cancelar reserva ou outro contato: reference_intent leva à equipe, sem regex', async () => {
  const { groundingValidateResponse } = await loadEngine(SOURCES.core, ['groundingValidateResponse'], { turnText: 'quero outra coisa' });
  for (const intent of ['change_booking', 'other_contact']) {
    const out = groundingValidateResponse(reply({ reply: 'Posso mudar sim, já troquei.', reference_intent: intent }), CONTEXT, [], CATALOG, { rows: [] });
    assert.equal(out.handoff, true, intent);
    assert.match(out.text, /HUMANO_SOLICITADO/);
    assert.doesNotMatch(out.text, /troquei/);
  }
  const normal = groundingValidateResponse(reply(), CONTEXT, [], CATALOG, { rows: [] });
  assert.equal(normal.text, 'Claro, posso ajudar.');
});

test('[nubia] reply_assertions: endereço, desculpa de memória e reserva concluída são declarados pelo Gemini', async () => {
  const { groundingValidateResponse } = await loadEngine(SOURCES.core, ['groundingValidateResponse']);
  const validate = (value, appointments = { rows: [] }) => groundingValidateResponse(value, CONTEXT, [], CATALOG, appointments);
  // Frase com palavras de endereço, mas o Gemini diz que não afirma endereço: passa (antes um regex a desviava).
  assert.equal(validate(reply({ reply: 'Temos uma rua de acesso fácil e um bairro tranquilo.' })).text, 'Temos uma rua de acesso fácil e um bairro tranquilo.');
  // Endereço sem palavra-chave, declarado pelo Gemini: não vai como texto livre.
  const address = validate(reply({ reply: 'Fica ao lado da padaria.', reply_assertions: { ...ASSERTIONS, states_address: true } }));
  assert.match(address.text, /HUMANO_SOLICITADO/, 'sem endereço oficial verificado, equipe confirma');
  assert.throws(() => validate(reply({ reply: 'Desculpe, não consigo recordar da nossa conversa.', reply_assertions: { ...ASSERTIONS, memory_excuse: true } })), /Memory excuse blocked/);
  assert.equal(validate(reply({ reply: 'Esqueci de dizer: temos estacionamento.' })).text, 'Esqueci de dizer: temos estacionamento.');
  assert.throws(() => validate(reply({ reply: 'Pronto, deixei seu horário combinado.', reply_assertions: { ...ASSERTIONS, claims_booking_or_payment_done: true } })), /Unexecuted action claim/);
  assert.equal(validate(reply({ reply: 'Seu agendamento confirmado será revisado.' })).text, 'Seu agendamento confirmado será revisado.');
});

test('[nubia] campos novos ausentes ou fora do contrato falham fechado', async () => {
  const { groundingValidateResponse } = await loadEngine(SOURCES.core, ['groundingValidateResponse']);
  const validate = value => groundingValidateResponse(value, CONTEXT, [], CATALOG, { rows: [] });
  const base = reply();
  delete base.reply_assertions;
  assert.throws(() => validate(base), /Invalid structured reply/);
  assert.throws(() => validate(reply({ reply_assertions: { states_address: false, memory_excuse: false } })), /Invalid structured reply/);
  assert.throws(() => validate(reply({ reply_assertions: { ...ASSERTIONS, states_address: 'false' } })), /Invalid structured reply/);
  assert.throws(() => validate(reply({ reference_intent: 'talvez' })), /Invalid structured reply/);
});

test('[nubia] pergunta de endereço não é desviada por regex antes do Gemini (action=location do esquema resolve)', async () => {
  const { groundingDirectReply } = await loadEngine(SOURCES.core, ['groundingDirectReply']);
  assert.equal(groundingDirectReply('Qual o endereço de vocês?'), null);
  assert.equal(groundingDirectReply('onde fica a clínica?'), null);
  assert.equal(groundingDirectReply('[audio]').source, 'unsupported_media', 'placeholder técnico continua');
});

test('[nubia] data dita sem ano na virada: janeiro é o próximo, e o ano escrito vale como foi escrito', async () => {
  const { groundingDateFromEvidence } = await loadEngine(SOURCES.core, ['groundingDateFromEvidence']);
  const dita = text => groundingDateFromEvidence(text, '2026-12-25T12:00:00-03:00', CONTEXT);
  assert.equal(dita('pode ser 05/01?'), '2027-01-05');
  assert.equal(dita('pode ser 30/12?'), '2026-12-30');
  assert.equal(dita('foi no dia 20/12'), '2026-12-20', 'data recém-passada continua passada');
  assert.equal(dita('05/01/2026'), '2026-01-05');
});

test('[nubia] declaração de pagamento: só o gatilho configurado é comando; frases prontas saíram', async () => {
  const withTrigger = { settings: { settings: { payment_signal_enabled: true, appointment_payment_trigger: 'SINAL PAGO' } } };
  for (const file of Object.values(SOURCES)) {
    const { isPaymentSignalPaidText } = await loadEngine(file, ['isPaymentSignalPaidText']);
    assert.equal(isPaymentSignalPaidText('SINAL PAGO', withTrigger), true);
    assert.equal(isPaymentSignalPaidText('sinal   pago', withTrigger), true);
    for (const phrase of ['paguei o sinal', 'já paguei o sinal', 'pix realizado', 'pagamento realizado']) {
      assert.equal(isPaymentSignalPaidText(phrase, withTrigger), false, phrase);
    }
  }
});

test('[nubia] composição de desfecho: validade vem de outcome_check do Gemini, não de regex na prosa', async () => {
  // Poda Fase 4.1 (ic_salon): composeSchedulingOutcomeReply e schedulingComposeReply sao exclusivos de canonical_v2/scheduling (Nubia) e foram removidos do Salon.
  for (const file of [SOURCES.core]) {
    const { composeSchedulingOutcomeReply } = await loadEngine(file, ['composeSchedulingOutcomeReply']);
    const code = read(file);
    const composerSchema = between(code, 'async function schedulingComposeReply(', 'async function composeSchedulingOutcomeReply(');
    assert.match(composerSchema, /outcome_check/);
    for (const key of ['says_unavailable', 'says_deposit_pending', 'says_payment_confirmed', 'asks_full_name']) assert.match(composerSchema, new RegExp(key));
    const runTurn = between(code, 'async function runTurn()', 'try {\n  const turnResult');
    assert.doesNotMatch(runTurn, /indisponivel\|ocupad/, 'regex de indisponível');
    assert.doesNotMatch(runTurn, /nome completo\/i\.test/, 'regex de nome completo');
    assert.doesNotMatch(runTurn, /\\b\(\?:sinal\|pendente\)/, 'regex de sinal pendente');
    assert.equal(typeof composeSchedulingOutcomeReply, 'function');
  }
});

test('[nubia] composeSchedulingOutcomeReply entrega outcome_check ao validador e cai no texto fixo se o Gemini negar', async () => {
  // Poda Fase 4.1 (ic_salon): composeSchedulingOutcomeReply foi removido de n8n/sources/salon/salon_engine.js por pertencer a canonical_v2.
  for (const file of [SOURCES.core]) {
    const code = read(file);
    const hook = /try \{\n\s*const turnResult = await runTurn\(\);/.exec(code);
    let composed = { reply: 'Esse horário não está livre.', price_claims: [], outcome_check: { says_unavailable: true, says_deposit_pending: false, says_payment_confirmed: false, asks_full_name: false } };
    const engine = await new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', code.replace(hook[0],
      `geminiTenantBudget={tenant_id:'tenant',daily_limit:100};turn={token:'token',boundary_id:'session',messages:[{event_id:'now',text:'oi',received_at:'2026-10-23T22:01:00-03:00'}]};return {composeSchedulingOutcomeReply};\n` + hook[0]))
      .call({ helpers: { httpRequest: async options => {
        if (options.url.endsWith('/rpc/magia_gemini_reserve')) return { allowed: true };
        if (options.url.endsWith('/rpc/magia_gemini_release')) return {};
        assert.ok(options.url.includes('generativelanguage.googleapis.com'));
        const system = (options.body.system_instruction?.parts || []).map(part => part.text || '').join(' ');
        const input = JSON.parse(options.body.contents[0].parts[0].text);
        const answer = system.includes('NORIA_SERVICE_PRICE_AUDIT')
          ? { scope_key: input.scope_key, complete: true, segments: [{ text: input.reply, kind: 'non_factual', evidence: [] }] } : composed;
        return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(answer) }] } }] };
      } } }, { tenant_slug: 'fixture', tenant_id: 'tenant', text: 'oi' },
      { GEMINI_API_KEY: 'fixture', GEMINI_ENABLED: 'true', SUPABASE_URL: 'https://fixture.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fixture' }, {}, () => ({}));
    const ctx = { tenant: { id: 'tenant', name: 'Fixture' }, settings: { settings: { grounding_mode: 'canonical_v2', system_prompt: 'Fixture', ai_model: 'gemini-3.5-flash-lite' } } };
    const valid = (text, check) => check?.says_unavailable === true;
    const ok = await engine.composeSchedulingOutcomeReply(ctx, [], CATALOG, {}, { outcome: 'slot_unavailable' }, 'texto fixo', valid);
    assert.equal(ok, 'Esse horário não está livre.', file);
    composed = { ...composed, reply: 'Pode ser ocupado ou indisponível, quem sabe.', outcome_check: { ...composed.outcome_check, says_unavailable: false } };
    const rejected = await engine.composeSchedulingOutcomeReply(ctx, [], CATALOG, {}, { outcome: 'slot_unavailable' }, 'texto fixo', valid);
    assert.equal(rejected, 'texto fixo', 'palavras de indisponibilidade na prosa não bastam; o campo manda');
  }
});

test('[nubia] instrução de geração proíbe saudação repetida (grounded e services_v1); runTurn não corta mais por lista de saudações', () => {
  const code = read(SOURCES.core);
  const grounded = between(code, 'async function callGroundedGemini(', 'function schedulingEnabled(');
  assert.match(grounded, /opening=false[^']*sem saudação|sem saudação[^']*opening=false/i, 'instrução de saudação no grounded');
  const compose = between(code, 'async function servicesComposeReply(', 'function servicesReceiptFrom(');
  assert.match(compose, /nao abra com saudacao|sem saudacao/i, 'instrução de saudação no services_v1');
  const runTurn = between(code, 'async function runTurn()', 'try {\n  const turnResult');
  assert.doesNotMatch(runTurn, /removeMidConversationGreeting/);
  assert.doesNotMatch(runTurn, /isBotFrustrationText/);
  assert.doesNotMatch(runTurn, /sessionReferenceIntent/);
  assert.doesNotMatch(code, /function sessionReferenceIntent\(/);
});

// ======================================================================================================================
// Caminho comum do runTurn (legado com tags) em Núbia-core e Salon: decisões vêm das tags do Gemini
// ======================================================================================================================
const CHAT = '5511111111111@s.whatsapp.net';
const SERVICES = [
  { external_id: 'corte', name: 'Corte', category: 'Cabelo', description: 'Corte', price: 50, billing_unit: 'sessao', estimated_hours: 1 },
  { external_id: 'escova', name: 'Escova', category: 'Cabelo', description: 'Escova', price: 40, billing_unit: 'sessao', estimated_hours: 0.5 },
];

// outbound: envios da IA nos últimos 30 minutos, com o raw_payload que cada caminho grava (resposta de turno, flyer, follow-up).
async function runTurn(file, { text, responses, history = [], settingsExtra = {}, outbound = [] }) {
  const code = read(file);
  const execute = new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', "const NORIA_NODE_PHASE = 'single';\n" + code);
  const calls = [], events = [];
  let sentText = '', generations = 0;
  const input = {
    tenant_id: 't-salon', tenant_slug: 'salon', remoteJid: CHAT, instance: 'salon',
    noria_client_policy: { contract: 'noria_policy_v2', tenant_id: 't-salon', tenant_slug: 'salon', profile: 'services_booking_v2', capability: 'standard',
      audio_enabled: false, scheduling_enabled: false, modules: { turn_pipeline: { contract: 'noria_turn_pipeline_v1' } } },
  };
  const environment = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'fake', GEMINI_ENABLED: 'true', GEMINI_API_KEY: 'fake',
    EVOLUTION_API_URL_SALON: 'https://evo.test', EVOLUTION_API_KEY_SALON: 'fake', EVOLUTION_INSTANCE_SALON: 'salon', NORIA_INGRESS_FORWARD_TOKEN_SALON: 'fake' };
  const settings = { whatsapp_processing_mode: 'conversation_core_v1', ai_model: 'gemini-2.5-flash-lite', ai_enabled: true, system_prompt: 'Atendente do salão',
    timezone: 'America/Sao_Paulo', gemini_daily_limit: 80, payment: { enabled: false }, ...settingsExtra };
  const httpRequest = async ({ method, url, body }) => {
    const u = new URL(url); calls.push({ method, url, body });
    if (u.hostname === 'evo.test') { sentText = body.text; return { key: { id: 'sent-1' } }; }
    if (u.hostname === 'generativelanguage.googleapis.com') {
      const value = Array.isArray(responses) ? responses[generations++] : responses;
      return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: value }] } }], usageMetadata: {} };
    }
    assert.equal(u.hostname, 'db.test');
    const table = u.pathname.split('/').at(-1);
    if (table === 'magia_turn_suppression_status') return { contract: 'noria_turn_lifecycle_v1', evidence: {} };
    if (table === 'magia_gemini_reserve') return { allowed: true };
    if (['magia_gemini_release', 'magia_gemini_commit'].includes(table)) return {};
    if (table === 'contacts' || table === 'conversation_turn_queue') return [];
    if (table === 'magia_turn_lifecycle_status') return { ready: true, contract: 'noria_turn_lifecycle_v1' };
    if (table === 'magia_claim_turn') return { claimed: true, contract: 'noria_turn_lifecycle_v1', token: 'claim-1', boundary_id: 'initial', messages: [{ event_id: 'e0', id: 'w0', text, received_at: new Date().toISOString(), raw: {} }] };
    if (table === 'magia_begin_turn_delivery') return { id: 'd1', delivery_attempt_id: 'd1', dispatch_allowed: true, contract: 'noria_turn_lifecycle_v1' };
    if (table === 'magia_confirm_turn_delivery') return { confirmed: true, contract: 'noria_turn_lifecycle_v1' };
    if (table === 'magia_merge_channel_event_raw') return { applied: true };
    if (table === 'magia_commit_turn') return { committed: true, contract: 'noria_turn_lifecycle_v1' };
    if (table === 'magia_finish_turn') return { finished: true, contract: 'noria_turn_lifecycle_v1', outcome: body.p_outcome };
    if (table === 'tenants') return [{ id: 't-salon', slug: 'salon', status: 'active', name: 'Salão' }];
    if (table === 'tenant_settings') return [{ timezone: 'America/Sao_Paulo', settings }];
    if (table === 'ai_agents') return [{ model: 'gemini-2.5-flash-lite', max_tokens: 500, temperature: 0.45 }];
    if (table === 'channels') return [{ external_id: 'salon' }];
    if (table === 'tenant_service_catalog' || table === 'search_tenant_service_catalog') return SERVICES;
    if (table === 'channel_events') {
      if (method === 'PATCH' || method === 'POST') { events.push(body); return [{ id: 'out' }]; }
      if (u.searchParams.get('or') === '(ai_provider.is.null,ai_provider.neq.buffer)') return [...history];
      if (u.searchParams.get('sender_type') === 'eq.assistant') {
        const onlyReplies = u.searchParams.get('raw_payload->>grouped_message_ids') === 'not.is.null';
        return outbound.filter(row => !onlyReplies || row.raw_payload.grouped_message_ids).slice(0, Number(u.searchParams.get('limit')));
      }
      return [];
    }
    if (table === 'appointments') return [];
    throw Error('Unexpected ' + method + ' ' + u.pathname);
  };
  const result = await execute.call({ helpers: { httpRequest } }, input, environment, {}, () => ({}));
  const generation = calls.filter(c => c.url.includes('generateContent'));
  return { result: result.json, calls, events, sentText, generations: generation.length, prompt: JSON.stringify(generation[0]?.body || {}) };
}

for (const [label, file] of Object.entries(SOURCES)) {
  test(`[${label}] frustração com a IA: o veto por lista de palavras saiu; a tag do Gemini decide o handoff`, async () => {
    // Fala com palavras de frustração e o Gemini marca reclamação real: antes o regex da fala anulava o handoff.
    const complaint = await runTurn(file, { text: 'você é burra, quero falar com a gerência', responses: 'Sinto muito pelo ocorrido, vou chamar a equipe. [RECLAMACAO]' });
    assert.equal(complaint.result.ok, true, JSON.stringify(complaint.result));
    assert.ok(complaint.events.some(e => e.handoff === true && e.stage === 'Atendimento humano'), 'handoff pela tag do Gemini');
    // Frustração só com a resposta: o Gemini não marca reclamação e não há handoff.
    const plain = await runTurn(file, { text: 'você é burra, não foi isso', responses: 'Desculpe, vamos de novo: qual serviço você quer?' });
    assert.ok(!plain.events.some(e => e.handoff === true));
  });

  test(`[${label}] emoji de reclamação segue a tag do Gemini, não palavras da fala`, async () => {
    const withComplaint = await runTurn(file, { text: 'tive um problema aqui', responses: 'Sinto muito 😢😢 vou chamar a equipe [RECLAMACAO]' });
    assert.doesNotMatch(withComplaint.sentText, /\p{Extended_Pictographic}/u, 'reclamação sem emoji: ' + withComplaint.sentText);
    const normal = await runTurn(file, { text: 'tive um problema aqui', responses: 'Que pena 😢😢 me conta mais' });
    assert.equal((normal.sentText.match(/\p{Extended_Pictographic}/gu) || []).length, 1, 'regra de um emoji continua');
  });
}

// ======================================================================================================================
// Salon: callGemini sem regras por palavra (saudação, catálogo, dicas de público/idade/frustração, classificação)
// ======================================================================================================================
test('[salon] saudação no meio da conversa: o motor entrega o texto do Gemini; a exigência está na instrução', async () => {
  // Data relativa: com data fixa a conversa envelhece, vira retomada e a saudação volta a ser permitida.
  const history = [{ direction: 'outbound', sender_type: 'assistant', message_text: 'Oi! Como posso ajudar?', created_at: new Date(Date.now() - 6e5).toISOString() }];
  const run = await runTurn(SOURCES.salon, { text: 'quanto custa o corte?', history, responses: 'Oi, meu bem! O corte custa R$ 50.' });
  assert.equal(run.sentText, 'Oi, meu bem! O corte custa R$ 50.', 'sem corte por lista de saudações');
  assert.match(run.prompt, /não abra a resposta com saudação|nao abra a resposta com saudacao/i);
});

test('[salon] prompt sem dicas por regex (frustração, público, menor, idade, classificação)', async () => {
  const run = await runTurn(SOURCES.salon, { text: 'sou homem e tenho 15 anos, ia burra', responses: 'Entendi.' });
  for (const hint of ['Frustracao apenas', 'Homem querendo', 'Agendamento explicitamente para outra', 'Menor explicitamente', 'Idade explicita', 'Classificacao atual', 'Etapa sugerida']) {
    assert.ok(!run.prompt.includes(hint), 'dica por regex ainda no prompt: ' + hint);
  }
  assert.match(run.prompt, /frustra[cç][aã]o apenas com a resposta/i);
  assert.match(run.prompt, /CATALOGO_COMPLETO/);
});

test('[salon] catálogo completo: a tag [CATALOGO_COMPLETO] do Gemini aciona a lista oficial; a fala sozinha não', async () => {
  const viaTag = await runTurn(SOURCES.salon, { text: 'me mostra tudo que vocês oferecem', responses: 'Separei tudo para você: [CATALOGO_COMPLETO]' });
  assert.equal(viaTag.generations, 1);
  assert.match(viaTag.sentText, /Separei tudo para você/);
  assert.match(viaTag.sentText, /Corte/);
  assert.doesNotMatch(viaTag.sentText, /R\$\s*50/, 'pedido de lista sem preço não divulga valores');
  assert.match(viaTag.sentText, /Escova/);
  assert.doesNotMatch(viaTag.sentText, /CATALOGO_COMPLETO/);
  assert.ok(viaTag.events.some(e => e.ai_provider === 'catalog_db_direct'));
  const noTag = await runTurn(SOURCES.salon, { text: 'quais são todos os serviços?', responses: 'Temos vários serviços, qual te interessa?' });
  assert.equal(noTag.generations, 1, 'sem a palavra-gatilho no código, o Gemini é consultado');
  assert.equal(noTag.sentText, 'Temos vários serviços, qual te interessa?');
  const withPrices = await runTurn(SOURCES.salon, { text: 'me mostra o catálogo completo com os preços', responses: 'Separei tudo para você: [CATALOGO_COMPLETO_COM_PRECOS]' });
  assert.match(withPrices.sentText, /R\$\s*50/, 'pedido explícito de valores inclui os preços oficiais');
  assert.doesNotMatch(withPrices.sentText, /CATALOGO_COMPLETO_COM_PRECOS/);
});

test('código vivo sem as listas de palavras removidas', () => {
  const words = ['isBotFrustrationText', 'isRealServiceComplaintText', 'audienceSignals', 'explicitAgeFromText',
    'wantsFullCatalogRequest', 'divaCatalogIntro', 'classify', 'sessionReferenceIntent'];
  for (const [label, names] of [['core', words], ['salon', ['removeMidConversationGreeting', ...words]]]) {
    const code = read(SOURCES[label]);
    for (const name of names) assert.doesNotMatch(code, new RegExp('function ' + name + '\\('), label + ': ' + name);
  }
});

test('[salon] datas especiais entram em DATA/HORA OFICIAL; sem nenhuma na janela, o prompt é idêntico', async () => {
  const day = offset => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + offset * 864e5));
  const schedule = { is_24h: true };
  const prompt = async business_hours => (await runTurn(SOURCES.salon, { text: 'abre no feriado?', responses: 'Oi!', settingsExtra: { business_hours } }))
    .prompt.replace(/Horario atual: \d\d:\d\d/, '');
  const special = await prompt({ ...schedule, date_hours: { [day(3)]: { start: '09:00', end: '13:00' } }, holidays: [day(5).slice(5)] });
  assert.match(special, new RegExp('prevalecem sobre o dia da semana\\): ' + day(3) + ' \\([^)]+\\): 09:00 às 13:00; ' + day(5) + ' \\([^)]+\\): fechado\\.'));
  const plain = await prompt(schedule);
  assert.doesNotMatch(plain, /prevalecem sobre o dia da semana/);
  assert.equal(await prompt({ ...schedule, date_hours: { [day(40)]: { closed: true } } }), plain);
});

// ======================================================================================================================
// Trava de laço nos dois motores (24/12/2026): o salão não tinha nenhuma; só respostas de turno contam
// ======================================================================================================================
const replies = count => Array.from({ length: count }, (_, i) => ({ id: 'r' + i, raw_payload: { grouped_message_ids: ['w' + i] } }));
const flyers = count => Array.from({ length: count }, (_, i) => ({ id: 'f' + i, raw_payload: { flyer_id: 'tabela' } }));
const followUps = count => Array.from({ length: count }, (_, i) => ({ id: 'u' + i, raw_payload: { follow_up: { job_id: 'j' + i } } }));
const stopped = run => run.result.reason === 'conversation_loop_guard';

test('[salon] trava de laço: 30 respostas em 30 minutos param a IA, avisam a equipe e nada vai para a pessoa', async () => {
  const run = await runTurn(SOURCES.salon, { text: 'e agora?', responses: 'Oi!', outbound: replies(30) });
  assert.equal(run.result.ok, true, JSON.stringify(run.result));
  assert.ok(stopped(run));
  assert.equal(run.generations, 0, 'nenhum token gasto');
  assert.equal(run.sentText, '');
  assert.ok(!run.calls.some(c => /evo\.test|magia_begin_turn_delivery/.test(c.url)), 'nenhuma tentativa de envio');
  assert.ok(run.events.some(e => e.handoff === true && e.stage === 'Atendimento humano' && e.service === 'atendimento_humano'
    && e.ai_provider === 'conversation_loop_guard'));
  // Sem envio não há prova para encerrar como 'done' (magia_turn_terminal_evidence): o turno fica retido para a equipe.
  assert.deepEqual(run.calls.filter(c => c.url.includes('magia_finish_turn')).map(c => c.body.p_outcome), ['review']);
});

for (const [label, file] of Object.entries(SOURCES)) {
  test(`[${label}] trava de laço: 22 respostas seguem; flyers e mensagens automáticas não contam`, async () => {
    for (const outbound of [replies(22), [...replies(22), ...flyers(20), ...followUps(5)]]) {
      const run = await runTurn(file, { text: 'e o horário?', responses: 'Pode ser sim!', outbound });
      assert.ok(!stopped(run));
      assert.equal(run.sentText, 'Pode ser sim!');
    }
  });

  test(`[${label}] trava de laço: contato que repete o mesmo texto para em 10 respostas; sem repetição, segue`, async () => {
    const menu = 'Escolha uma opção: 1- Segunda via 2- Falar com atendente';
    const at = i => new Date(Date.now() - (20 - i) * 60000).toISOString();
    const bot = Array.from({ length: 7 }, (_, i) => ({ id: 'h' + i, direction: 'inbound', sender_type: 'contact', message_text: menu, created_at: at(i) }));
    const person = bot.map((row, i) => ({ ...row, message_text: 'Pergunta diferente sobre o atendimento número ' + i }));
    assert.ok(stopped(await runTurn(file, { text: menu, responses: 'Oi!', history: bot, outbound: replies(10) })));
    assert.ok(!stopped(await runTurn(file, { text: menu, responses: 'Oi!', history: person, outbound: replies(10) })));
  });
}

// ======================================================================================================================
// CORE, caminho em texto livre (tenant noria): o motor não acrescenta política que o tenant não tem (auditoria de 24/12/2026)
// ======================================================================================================================
const REQUEST = { mode: 'operator_confirmation', received_template: 'Anotei, {nome}: {servicos}, {data}, às {hora}.', confirmation_template: 'Confirmado.', slot_rejected_template: 'Indisponível.' };

test('[core] tenant sem agendamento: o prompt não traz agendamento, sinal, público, idade nem ordem para não chamar a equipe', async () => {
  const run = await runTurn(SOURCES.core, { text: 'sou homem, tenho 15 anos e quero marcar uma reunião', responses: 'Vou passar para a equipe. [HUMANO_SOLICITADO]' });
  assert.equal(run.result.ok, true, JSON.stringify(run.result));
  assert.doesNotMatch(run.prompt, /CRIAR_AGENDAMENTO|pending_payment|SINAL PAGO|sinal\/pagamento/i);
  assert.doesNotMatch(run.prompt, /Homem querendo|Menor explicitamente|Idade explicita|para outra pessoa\/mulher|Frustracao apenas|Classificacao atual|Etapa sugerida/i);
  assert.doesNotMatch(run.prompt, /sem chamar humano|não diga que precisa confirmar com a equipe|Use humano apenas/i);
  assert.match(run.prompt, /não registra agendamento/i);
  assert.ok(run.events.some(e => e.handoff === true), 'o pedido da pessoa segue para a equipe pela tag do Gemini');
});

test('[core] tom e condução vêm só do prompt do tenant; o motor fica com interpretação e fatos', async () => {
  const run = await runTurn(SOURCES.core, { text: 'fala tu', responses: 'Olá! Como posso ajudar?' });
  assert.doesNotMatch(run.prompt, /coé|qual a boa|respostas secas|com personalidade|UMA pergunta por mensagem/i);
  assert.match(run.prompt, /INTERPRETAÇÃO SEMÂNTICA/);
  assert.match(run.prompt, /Nunca invente benefício/);
  assert.match(run.prompt, /não repita informações já fornecidas/);
});

test('[salon] tenant com pedido confirmado pela equipe: o protocolo do pedido continua no prompt, sem sinal', async () => {
  const run = await runTurn(SOURCES.salon, { text: 'quero marcar corte', responses: 'Qual dia?', settingsExtra: { appointment_request: REQUEST } });
  assert.match(run.prompt, /CRIAR_AGENDAMENTO\|nome=/);
  assert.match(run.prompt, /use somente nomes exatos desta lista do catálogo[^\n]*Corte; Escova/);
  assert.doesNotMatch(run.prompt, /pending_payment|SINAL PAGO|\ba cliente\b/i);
});

for (const [label, file] of Object.entries(SOURCES)) test('[' + label + '] tag de criação sem agendamento ligado: nada é gravado nem prometido, e a equipe assume', async () => {
  const date = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  const run = await runTurn(file, { text: 'quero marcar corte, Ana Souza', history: [],
    responses: `Prontinho, marcado! [ACAO: CRIAR_AGENDAMENTO|nome=Ana Souza|servico=Corte|data=${date}|hora=10:00|duracao=120|status=pending_payment]` });
  assert.equal(run.result.ok, true, JSON.stringify(run.result));
  assert.ok(!run.calls.some(c => c.method === 'POST' && /\/appointments$/.test(new URL(c.url).pathname)), 'nenhum agendamento gravado');
  assert.doesNotMatch(run.sentText, /sinal|marcado|agendamento/i);
  assert.ok(run.sentText.trim());
  assert.ok(run.events.some(e => e.handoff === true && e.ai_error === 'appointment_not_created'));
});

// 09/11/2026: a resposta do Gemini tinha só marcações; depois de limpar, o texto ficou vazio e a Evolution recusou com 400.
test('[core] resposta só com marcações: o pedido de atendente envia o aviso; sem ele nada sai; o evento guarda quais vieram', async () => {
  const handoff = await runTurn(SOURCES.core, { text: 'quero falar com alguém', responses: '[HUMANO_SOLICITADO]' });
  assert.equal(handoff.result.ok, true, JSON.stringify(handoff.result));
  assert.ok(handoff.sentText.trim());
  assert.deepEqual(handoff.events.find(e => e.raw_payload?.reply_actions).raw_payload.reply_actions,
    { human_requested: true, complaint: false, appointment_tag: null, text_empty: true });
  const empty = await runTurn(SOURCES.core, { text: 'deixa pra lá', responses: '[ACAO: CANCELAR_PEDIDO]' });
  assert.equal(empty.result.ok, false);
  assert.equal(empty.sentText, '');
});

test('[core] palavra solta não dispara catálogo pronto: quem responde é o Gemini', async () => {
  for (const text of ['Trabalho com serviços de limpeza, somos 12 no comercial', 'Sou da Regatas Sul, o que vocês fazem?', 'obrigada, amiga']) {
    const run = await runTurn(SOURCES.core, { text, responses: 'Entendi! Qual é o seu cargo?' });
    assert.equal(run.generations, 1, text);
    assert.equal(run.sentText, 'Entendi! Qual é o seu cargo?', text);
  }
});
