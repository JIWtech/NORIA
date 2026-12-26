// Verificações mínimas e locais (sem rede) da EXT Núbia v2. Executa a fonte real via AsyncFunction,
// com um httpRequest falso. Rodar: node --test scripts/test_nubia_extension_v2.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const code = fs.readFileSync(path.join(__dirname, '../n8n/sources/nubia_extension.js'), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const TENANT = '563a93cd-a5c1-4412-a65f-be2e2d41bb88';
const TOKEN = '7c1f0a52-3b8e-4d6a-9f21-0a5b6c7d8e9f';

// Dados de teste sintéticos (a fonte da EXT não contém nenhum deles).
const baseSettings = () => ({
  whatsapp_processing_mode: 'conversation_core_v1', attendance_lifecycle: 'session_v2',
  payment_signal_enabled: true, appointment_payment_trigger: 'SINAL PAGO', payment: { deposit_percentage: 50 },
  appointment_scheduling: { enabled: true, duration_minutes: 90, units: { u1: { name: 'Unidade', capacities: { r_a: 2 } } }, service_resources: { svc_a: 'r_a', svc_b: 'r_zero' } },
  business_facts: { service_guidance: {
    g_human: { services: ['svc_sun'], booking: 'human', before_message: 'blk_prep' },
    g_ai: { services: ['svc_a'], before_message: 'blk_prep' } } },
  approved_messages: { enabled: true, revision: 'rev-x', catalog_prices: { svc_a: 10, svc_b: 20 },
    blocks: { blk_a: { text: 'Servico A - R$ 10,00', service_ids: ['svc_a'] }, blk_prep: { text: 'Preparo geral', service_ids: [] },
      blk_bad: { text: 'Servico B - R$ 99,00', service_ids: ['svc_b'] } } },
});
const catalog = () => [
  { external_id: 'svc_a', name: 'A', category: 'c', active: true, price: '10', metadata: {} },
  { external_id: 'svc_b', name: 'B', category: 'c', active: true, price: '20', metadata: {} },
  { external_id: 'svc_sun', name: 'S', category: 'c', active: true, price: '30', metadata: {} },
  { external_id: 'svc_off', name: 'O', category: 'c', active: false, price: '40', metadata: {} },
];
async function run({ settings = baseSettings(), semantic, extra = {}, tenantSlug = 'clinica_nubia_oficial', catalogRows = catalog() } = {}) {
  const httpRequest = async ({ url }) => {
    if (url.includes('/tenants?')) return [{ id: TENANT, slug: 'clinica_nubia_oficial', status: 'active' }];
    if (url.includes('/channels?')) return [{ external_id: 'inst', status: 'active' }];
    if (url.includes('/tenant_settings?')) return [{ settings }];
    if (url.includes('/tenant_service_catalog?') && !catalogRows) throw new Error('Request failed with status code 503');
    if (url.includes('/tenant_service_catalog?')) return catalogRows;
    if (url.includes('/follow_up_policies?')) return [{ enabled: true, steps: [{ key: 's1' }] }];
    throw new Error('unexpected request ' + url);
  };
  const input = { noria_phase: 'commercial_decision', noria_extension: 'nubia', noria_contract_version: '2.0', tenant_id: TENANT, tenant_slug: tenantSlug,
    instance: 'inst', remoteJid: '5500@s.whatsapp.net', turn: { claimed: true, contract: 'noria_turn_lifecycle_v1', tenant_slug: 'clinica_nubia_oficial', instance: 'inst', token: TOKEN, boundary_id: 'initial', messages: [{ event_id: 'm1', text: 'Maria Silva no turno atual' }] },
    noria_business_context: { session_id: 'initial', request_id: 'm1:' + TOKEN },
    semantic_intent: semantic ? { contract: 'noria_services_semantic_intent_v1', confidence: 'high', evidence_ids: ['m1'], secondary_intents: [], services: [], info_requests: [], slots: {},
      payment: { declared: false }, human: { requested: false }, conversation: { topic_change: false, requires_clarification: false }, customer_disposition: { value: 'active' }, ambiguities: [], ...semantic } : undefined,
    ...extra };
  const out = await new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', code).call({ helpers: { httpRequest } }, input,
    { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' }, {}, () => ({}));
  return out.json;
}
const ref = (service_id, role) => ({ service_id, role, evidence_ids: ['m1'] });
const slots = { unit_id: 'u1', date: '2030-01-15', time: '10:00', customer_name: 'Maria Silva', evidence_ids: ['m1'], name_evidence_ids: ['m1'] };
const availability = { source: 'magia_appointment_availability', tenant_id: TENANT, remote_jid: '5500@s.whatsapp.net', session_id: 'initial', request_id: 'm1:' + TOKEN, turn_token: TOKEN,
  unit_id: 'u1', service_id: 'svc_a', date: '2030-01-15', time: '10:00', available_starts: ['10:00'] };
const bookingProof = { contract: 'current_booking_authorization_v1', identity: { tenant_id: TENANT, instance: 'inst', remote_jid: '5500@s.whatsapp.net', session_id: 'initial', request_id: 'm1:' + TOKEN, turn_token: TOKEN }, proposal: { service_id: 'svc_a', unit_id: 'u1', date: slots.date, time: slots.time, customer_name: slots.customer_name }, status: 'accepted', evidence_ids: ['m1'] };

test('banco sem resposta na leitura do cadastro usa o código que o CORE devolve para a fila', async () => {
  const out = await run({ semantic: { primary_intent: 'other' }, catalogRows: null });
  assert.equal(out.commercial_decision_status, 'error');
  assert.equal(out.commercial_decision_error, 'COMMERCIAL_SOURCE_UNAVAILABLE');
});

test('ambiguidade preserva bloco comum, fatos independentes e segurança', async () => {
  const settings = baseSettings();
  settings.approved_messages.blocks.common = { text: 'A R$ 10,00 e B R$ 20,00', service_ids: ['svc_a', 'svc_b'] };
  settings.business_facts.locations = [{ id: 'u1', verified: true, address: 'Rua 1' }];
  const request = topic => ({ topic, service_ids: [], evidence_ids: ['m1'] });
  const ambiguity = { kind: 'service', candidate_service_ids: ['svc_a', 'svc_b', 'svc_off'] };
  let d = (await run({ settings, semantic: { primary_intent: 'ambiguous', ambiguities: [ambiguity], info_requests: [request('price'), request('health_or_safety')] } })).commercial_decision;
  assert.deepEqual(d.ambiguous_references[0].candidates.map(c => c.service_id), ['svc_a', 'svc_b']);
  assert.ok(d.actions.present_information.block_keys.includes('common'));
  assert.equal(d.actions.handoff.required, true, JSON.stringify(d));
  delete settings.approved_messages.blocks.common;
  d = (await run({ settings, semantic: { primary_intent: 'ambiguous', ambiguities: [ambiguity], info_requests: [request('presentation')] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, []);
  d = (await run({ settings, semantic: { primary_intent: 'ambiguous', ambiguities: [{ kind: 'unit', candidate_service_ids: [] }], info_requests: [request('location'), request('payment_terms')] } })).commercial_decision;
  assert.ok(d.facts.some(f => f.fact_id === 'location.u1.address'));
  assert.ok(d.facts.some(f => f.fact_id === 'payment.deposit_percentage'));
});

test('ambiguidade de serviço permite somente bloco comum de preço', async () => {
  const settings = baseSettings();
  settings.approved_messages.blocks.common = { text: 'A R$ 10,00 e B R$ 20,00', service_ids: ['svc_a', 'svc_b'] };
  const semantic = { primary_intent: 'ambiguous', ambiguities: [{ kind: 'service', candidate_service_ids: ['svc_a', 'svc_b'] }], info_requests: [{ topic: 'price', service_ids: [], evidence_ids: ['m1'] }] };
  const d = (await run({ settings, semantic })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['common']);
});

test('ambiguidade não serviço preserva localização e pagamento', async () => {
  const settings = baseSettings(); settings.business_facts.locations = [{ id: 'u1', verified: true, address: 'Rua 1' }];
  const d = (await run({ settings, semantic: { primary_intent: 'ambiguous', conversation: { topic_change: false, requires_clarification: true }, info_requests: ['location', 'payment_terms'].map(topic => ({ topic, service_ids: [], evidence_ids: ['m1'] })) } })).commercial_decision;
  assert.ok(d.facts.some(f => f.fact_id === 'location.u1.address'));
  assert.ok(d.facts.some(f => f.fact_id === 'payment.deposit_percentage'));
});

test('saúde de baixa confiança exige handoff', async () => {
  const d = (await run({ semantic: { primary_intent: 'ambiguous', confidence: 'low', ambiguities: [{ kind: 'service', candidate_service_ids: ['svc_a', 'svc_b'] }], info_requests: [{ topic: 'health_or_safety', service_ids: [], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.equal(d.actions.handoff.required, true, JSON.stringify(d));
  assert.ok(d.reason_codes.includes('NO_AUTHORIZED_SOURCE_FOR_TOPIC'));
});

test('consulta informativa não gera disponibilidade nem reserva e aponta bloco aprovado', async () => {
  const d = (await run({ semantic: { primary_intent: 'info_inquiry', services: [ref('svc_a', 'asked_about')], info_requests: [{ topic: 'presentation', service_ids: ['svc_a'], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.equal(d.status, 'ok');
  assert.equal(d.actions.create_reservation.allowed, false);
  assert.equal(d.actions.check_availability.allowed, false);
  assert.deepEqual(d.actions.present_information.block_keys, ['blk_a']);
  assert.ok(d.facts.some(f => f.fact_id === 'service.svc_a.price' && f.value === '10.00'));
});

test('seleção de serviço não reserva; reserva exige intenção, disponibilidade da RPC e nome', async () => {
  let d = (await run({ semantic: { primary_intent: 'info_inquiry', services: [ref('svc_a', 'selected')] } })).commercial_decision;
  assert.equal(d.actions.create_reservation.allowed, false);
  assert.equal(d.actions.check_availability.allowed, false);
  const booking = { primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots };
  d = (await run({ semantic: booking })).commercial_decision;
  assert.equal(d.actions.check_availability.allowed, true);
  assert.equal(d.actions.create_reservation.allowed, false);
  assert.equal(d.actions.create_reservation.reason, 'AVAILABILITY_NOT_VERIFIED');
  d = (await run({ semantic: booking, extra: { availability, booking_authorization: { contract: 'current_booking_authorization_v1', identity: { tenant_id: TENANT, instance: 'inst', remote_jid: '5500@s.whatsapp.net', session_id: 'initial', request_id: 'm1:' + TOKEN, turn_token: TOKEN }, proposal: { service_id: 'svc_a', unit_id: 'u1', date: slots.date, time: slots.time, customer_name: slots.customer_name }, status: 'accepted', evidence_ids: ['m1'] } } })).commercial_decision;
  assert.equal(d.actions.create_reservation.allowed, true);
  assert.equal(d.actions.create_reservation.params.operation, 'magia_reserve_session_appointment');
  d = (await run({ semantic: booking, extra: { availability: { ...availability, turn_token: 'outro' } } })).commercial_decision;
  assert.equal(d.actions.create_reservation.allowed, false);
});

test('serviço ambíguo ou desconhecido não é resolvido arbitrariamente', async () => {
  let d = (await run({ semantic: { primary_intent: 'ambiguous', services: [ref('svc_a', 'mentioned')], ambiguities: [{ kind: 'service', candidate_service_ids: ['svc_a', 'svc_b'] }], conversation: { topic_change: false, requires_clarification: true } } })).commercial_decision;
  assert.equal(d.actions.check_availability.allowed, false);
  assert.ok(d.reason_codes.includes('CLARIFICATION_REQUIRED'));
  d = (await run({ semantic: { primary_intent: 'booking_intent', services: [ref('svc_inexistente', 'booking_target')], slots } })).commercial_decision;
  assert.equal(d.status, 'refused');
  assert.ok(d.reason_codes.includes('UNKNOWN_SERVICE_ID'));
  d = (await run({ semantic: { primary_intent: 'booking_intent', services: [ref('svc_a', 'selected'), ref('svc_b', 'selected')], slots } })).commercial_decision;
  assert.equal(d.actions.check_availability.allowed, false);
  assert.deepEqual(d.actions.check_availability.missing, ['service_choice']);
});

// Caso real (27/11): pedido de agendamento de um serviço só agendado pela equipe, citado com interesse e sem escolha formal.
test('agendamento de serviço de atendimento humano citado só com interesse encaminha para a equipe', async () => {
  let d = (await run({ semantic: { primary_intent: 'booking_intent', services: [ref('svc_sun', 'interested')] } })).commercial_decision;
  assert.equal(d.actions.handoff.required, true, JSON.stringify(d.actions));
  assert.equal(d.actions.handoff.reason, 'BOOKING_MODE_HUMAN');
  assert.equal(d.actions.check_availability.allowed, false);
  // Serviço agendável pela IA, único de interesse na mensagem atual: sem equipe, e o que falta para consultar a agenda é o dia
  // (o serviço de interesse basta para a consulta; a reserva continua exigindo a escolha formal).
  d = (await run({ semantic: { primary_intent: 'booking_intent', services: [ref('svc_a', 'interested')] } })).commercial_decision;
  assert.equal(d.actions.handoff.required, false);
  assert.deepEqual(d.actions.check_availability.missing, ['date']);
  // Interesse misto (um humano e um da IA): pede a escolha.
  d = (await run({ semantic: { primary_intent: 'booking_intent', services: [ref('svc_sun', 'interested'), ref('svc_a', 'interested')] } })).commercial_decision;
  assert.equal(d.actions.handoff.required, false);
});

// Caso real (27/11): o bloco aprovado do Jato no Bojo promete que a equipe explica e organiza o agendamento; sem handoff a promessa
// fica sem dono. A marcação team_follow_up é dado do tenant (approved_messages.blocks.<chave>), nunca leitura do texto.
test('bloco aprovado com team_follow_up encaminha para a equipe quando é autorizado', async () => {
  const settings = baseSettings();
  settings.approved_messages.blocks.blk_a.team_follow_up = true;
  const presentation = { primary_intent: 'info_inquiry', services: [ref('svc_a', 'asked_about')], info_requests: [{ topic: 'presentation', service_ids: ['svc_a'], evidence_ids: ['m1'] }] };
  let d = (await run({ settings, semantic: presentation })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['blk_a']);
  assert.equal(d.actions.handoff.required, true);
  assert.equal(d.actions.handoff.reason, 'APPROVED_BLOCK_TEAM_FOLLOW_UP');
  // Sem a marcação, nada muda.
  d = (await run({ semantic: presentation })).commercial_decision;
  assert.equal(d.actions.handoff.required, false);
  // Bloco marcado que não foi autorizado neste turno não encaminha.
  d = (await run({ settings, semantic: { primary_intent: 'info_inquiry', services: [ref('svc_b', 'asked_about')], info_requests: [{ topic: 'location', service_ids: [], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.equal(d.actions.handoff.required, false);
});

test('serviço sem recurso de agenda ou com atendimento humano não autoriza reserva automática', async () => {
  for (const id of ['svc_b', 'svc_sun']) {
    const d = (await run({ semantic: { primary_intent: 'booking_intent', services: [ref(id, 'booking_target')], slots }, extra: { availability: { ...availability, service_id: id } } })).commercial_decision;
    assert.equal(d.actions.create_reservation.allowed, false, id);
    assert.equal(d.actions.check_availability.allowed, false, id);
    assert.equal(d.actions.handoff.required, true, id);
  }
});

test('pagamento relatado só encaminha a declaração; nunca confirma e nunca escolhe entre reservas', async () => {
  const payment = { primary_intent: 'payment_report', payment: { declared: true, evidence_ids: ['m1'] } };
  let d = (await run({ semantic: payment, extra: { reservations: [{ id: 'a1', status: 'pending_payment' }] } })).commercial_decision;
  assert.equal(d.actions.forward_payment_declaration.allowed, true);
  assert.equal(d.actions.forward_payment_declaration.resulting_state, 'awaiting_verification');
  assert.equal(d.actions.confirm_payment.allowed, false);
  d = (await run({ semantic: payment, extra: { reservations: [{ id: 'a1', status: 'pending_payment' }, { id: 'a2', status: 'pending_payment' }] } })).commercial_decision;
  assert.equal(d.actions.forward_payment_declaration.allowed, false);
  assert.equal(d.actions.forward_payment_declaration.reason, 'AMBIGUOUS_PENDING_RESERVATIONS');
  assert.equal(d.actions.confirm_payment.allowed, false);
});

test('tenant, versão, identidade do turno ou evidência inválidos resultam em recusa', async () => {
  assert.equal((await run({ semantic: { primary_intent: 'other' }, tenantSlug: 'wesley_automoveis' })).commercial_decision_status, 'error');
  assert.equal((await run({ semantic: { primary_intent: 'other' }, extra: { noria_contract_version: '1.0' } })).commercial_decision_error, 'COMMERCIAL_CONTRACT_VERSION_MISMATCH');
  assert.equal((await run({ semantic: { primary_intent: 'other' }, extra: { noria_business_context: { session_id: 'initial', request_id: 'req:' + TOKEN } } })).commercial_decision_error, 'COMMERCIAL_TURN_IDENTITY_MISMATCH');
  const forged = (await run({ semantic: { primary_intent: 'booking_intent', evidence_ids: ['inexistente'], services: [ref('svc_a', 'booking_target')], slots } })).commercial_decision;
  assert.equal(forged.status, 'refused');
  assert.equal(forged.actions.check_availability.allowed, false);
  const old = (await run({ semantic: { primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots }, extra: { session_evidence: [{ id: 'h1', text: 'antigo', direction: 'inbound', sender_type: 'contact', session_id: 'initial' }] } })).commercial_decision;
  assert.equal(old.status, 'ok');
  const historyOnly = (await run({ semantic: { primary_intent: 'booking_intent', evidence_ids: ['h1'], services: [{ service_id: 'svc_a', role: 'booking_target', evidence_ids: ['h1'], session_id: 'initial' }], slots: { ...slots, evidence_ids: ['h1'], customer_name: '', name_evidence_ids: [] } }, extra: { session_evidence: [{ id: 'h1', text: 'antigo', direction: 'inbound', sender_type: 'contact', session_id: 'initial' }] } })).commercial_decision;
  assert.equal(historyOnly.status, 'refused');
  assert.equal(await run({ semantic: undefined }).then(r => r.commercial_decision.status), 'refused');
});

test('falta de configuração não autoriza ação comercial', async () => {
  const noSched = baseSettings(); delete noSched.appointment_scheduling;
  let d = (await run({ settings: noSched, semantic: { primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots } })).commercial_decision;
  assert.equal(d.actions.check_availability.allowed, false);
  assert.equal(d.actions.create_reservation.allowed, false);
  const noPay = baseSettings(); delete noPay.payment_signal_enabled; delete noPay.appointment_payment_trigger;
  d = (await run({ settings: noPay, semantic: { primary_intent: 'payment_report', payment: { declared: true, evidence_ids: ['m1'] } }, extra: { reservations: [{ id: 'a1', status: 'pending_payment' }] } })).commercial_decision;
  assert.equal(d.actions.forward_payment_declaration.allowed, false);
  const noMsg = baseSettings(); delete noMsg.approved_messages;
  d = (await run({ settings: noMsg, semantic: { primary_intent: 'info_inquiry', services: [ref('svc_a', 'asked_about')], info_requests: [{ topic: 'presentation', service_ids: ['svc_a'], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.deepEqual(d.approved_blocks, []);
  d = (await run({ semantic: { primary_intent: 'info_inquiry', customer_disposition: { value: 'declined', evidence_ids: ['m1'] } } })).commercial_decision;
  assert.equal(d.follow_up.action, 'none');
  assert.equal(d.follow_up.reason, 'DISPOSITION_ACTION_NOT_CONFIGURED');
});

const turnOf = over => ({ claimed: true, contract: 'noria_turn_lifecycle_v1', tenant_slug: 'clinica_nubia_oficial', instance: 'inst', token: TOKEN, boundary_id: 'initial', messages: [{ event_id: 'm1', text: 'x' }], ...over });

test('nome: vale se provado em mensagem do cliente da mesma sessão; recusado se inferido, de outra sessão ou do assistente', async () => {
  const booking = { primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots: { ...slots, name_evidence_ids: ['h1'], session_id: 'initial' } };
  const turnWithoutName = turnOf({ messages: [{ event_id: 'm1', text: 'quero agendar amanha' }] });
  const hist = (over = {}) => [{ id: 'h1', text: 'meu nome e Maria Silva', direction: 'inbound', sender_type: 'contact', session_id: 'initial', ...over }];
  const go = session_evidence => run({ semantic: booking, extra: { availability, booking_authorization: bookingProof, session_evidence, turn: turnWithoutName } });
  assert.equal((await go(hist())).commercial_decision.actions.create_reservation.allowed, true);
  assert.equal((await go(hist({ session_id: 'outra' }))).commercial_decision.status, 'refused');
  assert.equal((await go(hist({ direction: 'outbound', sender_type: 'ai' }))).commercial_decision.status, 'refused');
  assert.equal((await go(hist({ text: 'oi, tudo bem' }))).commercial_decision.status, 'refused');
  // nome sem evidência própria (inferido pelo modelo)
  const inferred = { ...booking, slots: { ...booking.slots, name_evidence_ids: [] } };
  assert.equal((await run({ semantic: inferred, extra: { availability } })).commercial_decision.status, 'refused');
  // a intenção de reservar continua exigindo evidência do turno atual
  const staleIntent = { ...booking, evidence_ids: ['h1'], services: [{ service_id: 'svc_a', role: 'booking_target', evidence_ids: ['h1'], session_id: 'initial' }] };
  assert.equal((await run({ semantic: staleIntent, extra: { availability, session_evidence: hist(), turn: turnWithoutName } })).commercial_decision.status, 'refused');
});

test('identidade do turno: request_id = <último event_id>:<token>, token uuid, contrato, slug e instância do claim', async () => {
  const sem = { primary_intent: 'other' };
  for (const [label, extra] of [
    ['request_id de outra mensagem', { noria_business_context: { session_id: 'initial', request_id: 'm9:' + TOKEN } }],
    ['sufixo sem o evento', { noria_business_context: { session_id: 'initial', request_id: 'x:m1:' + TOKEN } }],
    ['claim de outra instância', { turn: turnOf({ instance: 'outra' }) }],
    ['claim de outro tenant', { turn: turnOf({ tenant_slug: 'wesley_automoveis' }) }],
    ['contrato de fila ausente', { turn: turnOf({ contract: undefined }) }],
    ['token que não é uuid', { turn: turnOf({ token: 'tok' }), noria_business_context: { session_id: 'initial', request_id: 'm1:tok' } }],
  ]) assert.equal((await run({ semantic: sem, extra })).commercial_decision_error, 'COMMERCIAL_TURN_IDENTITY_MISMATCH', label);
  assert.equal((await run({ semantic: sem })).commercial_decision_status, 'ok');
});

test('disponibilidade: prova presa a tenant, conversa, sessão, solicitação, turno, serviço, unidade, data e horário', async () => {
  const booking = { primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots };
  const decide = async proof => (await run({ semantic: booking, extra: { availability: proof, booking_authorization: bookingProof } })).commercial_decision.actions.create_reservation;
  const ok = await decide(availability);
  assert.equal(ok.allowed, true);
  assert.equal(ok.idempotency_key, 'whatsapp:m1');
  assert.equal(ok.completion_claim_allowed, false);
  for (const field of ['tenant_id', 'remote_jid', 'session_id', 'request_id', 'turn_token', 'unit_id', 'service_id', 'date', 'time']) {
    const r = await decide({ ...availability, [field]: 'outro' });
    assert.equal(r.allowed, false, field);
    assert.equal(r.reason, 'AVAILABILITY_NOT_VERIFIED', field);
  }
  assert.equal((await decide({ ...availability, available_starts: ['11:30'] })).reason, 'SLOT_NOT_AVAILABLE');
  assert.equal((await decide(undefined)).reason, 'AVAILABILITY_NOT_VERIFIED');
});

test('saúde/segurança: sem fonte autorizada a EXT não deixa informar e exige humano', async () => {
  const d = (await run({ semantic: { primary_intent: 'info_inquiry', services: [ref('svc_a', 'asked_about')], info_requests: [{ topic: 'health_or_safety', service_ids: ['svc_a'], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.equal(d.status, 'ok');
  assert.equal(d.actions.present_information.allowed, false);
  assert.equal(d.actions.handoff.required, true);
  assert.ok(d.reason_codes.includes('NO_AUTHORIZED_SOURCE_FOR_TOPIC'));
  assert.deepEqual(d.approved_blocks, []);
});


test('auditoria de reserva é vinculada ao turno e à proposta', async () => {
 const booking = { primary_intent:'booking_intent', services:[ref('svc_a','booking_target')], slots };
 const proposal = { service_id:'svc_a', unit_id:'u1', date:slots.date, time:slots.time, customer_name:slots.customer_name };
 const identity = { tenant_id:TENANT, instance:'inst', remote_jid:'5500@s.whatsapp.net', session_id:'initial', request_id:'m1:'+TOKEN, turn_token:TOKEN };
 const proof = { contract:'current_booking_authorization_v1', identity, proposal, status:'accepted', evidence_ids:['m1'] };
 let d=(await run({semantic:booking})).commercial_decision;
 assert.deepEqual(d.actions.create_reservation.candidate,proposal);
 d=(await run({semantic:booking,extra:{availability}})).commercial_decision;
 assert.equal(d.actions.create_reservation.reason,'BOOKING_AUTHORIZATION_REQUIRED');
 d=(await run({semantic:booking,extra:{availability,booking_authorization:proof}})).commercial_decision;
 assert.equal(d.actions.create_reservation.allowed,true);
 for(const bad of [{...proof,proposal:{...proposal,customer_name:'Outro Nome'}},{...proof,evidence_ids:['outro']},{...proof,status:'unavailable'}]) {
  d=(await run({semantic:booking,extra:{availability,booking_authorization:bad}})).commercial_decision;
  assert.equal(d.actions.create_reservation.allowed,false); assert.equal(d.actions.handoff.required,true);
 }
 for(const status of ['blocked_real_name','blocked_audience']) {
  d=(await run({semantic:booking,extra:{availability,booking_authorization:{...proof,status}}})).commercial_decision;
  assert.equal(d.actions.create_reservation.allowed,false); assert.equal(d.actions.create_reservation.reason,status.toUpperCase());
 }
});


test('dados oficiais de Pix são autorizados apenas quando configurados', async () => {
 const settings=baseSettings(); settings.payment.pix_key='chave-teste'; settings.payment.pix_holder='Titular Teste'; settings.payment.pix_institution='Banco Teste';
 const d=(await run({settings,semantic:{primary_intent:'info_inquiry',info_requests:[{topic:'payment_terms',service_ids:[],evidence_ids:['m1']}]}})).commercial_decision;
 for(const [id,value] of [['payment.pix_key','chave-teste'],['payment.pix_holder','Titular Teste'],['payment.pix_institution','Banco Teste']]) assert.ok(d.facts.some(f=>f.fact_id===id && f.value===value));
});


test('cancelamento ou remarcação e incerteza não autorizam ações incompatíveis', async () => {
 for (const intent of ['cancellation','reschedule','slot_change']) {
  const d=(await run({semantic:{primary_intent:intent,secondary_intents:['booking_intent'],services:[ref('svc_a','booking_target')],slots},extra:{availability,booking_authorization:bookingProof}})).commercial_decision;
  assert.equal(d.actions.create_reservation.allowed,false); assert.equal(d.actions.handoff.required,true);
 }
 const d=(await run({semantic:{primary_intent:'payment_report',confidence:'low',payment:{declared:true,evidence_ids:['m1']}},extra:{reservations:[{id:'a',status:'pending_payment'}]}})).commercial_decision;
 assert.equal(d.actions.forward_payment_declaration.allowed,false);
});


test('política de público e mensagens de bloqueio vêm da configuração do tenant', async () => {
 const settings=baseSettings(); settings.business_facts.audience={exclusive_to:'female',allow_proxy_booking_for_female:true,policy:'política oficial',invalid_name_message:'Informe nome real',ineligible_booking_message:'Público definido'};
 const booking={primary_intent:'booking_intent',services:[ref('svc_a','booking_target')],slots};
 let d=(await run({settings,semantic:booking})).commercial_decision;
 assert.deepEqual(d.actions.create_reservation.audience_policy,{exclusive_to:'female',allow_proxy_booking_for_female:true,policy:'política oficial'});
 for(const [status,value] of [['blocked_real_name','Informe nome real'],['blocked_audience','Público definido']]) {
  d=(await run({settings,semantic:booking,extra:{availability,booking_authorization:{...bookingProof,status}}})).commercial_decision;
  assert.ok(d.facts.some(f=>f.fact_id==='booking.block_message' && f.value===value));
 }
});

// ---- incidentes NB Bronze 2026-11-12: sessão sem eco do modelo e fatos de público sob demanda
test('sessão: o modelo não precisa ecoar session_id (a prova é a evidência da própria sessão); session_id explícito de outra sessão continua recusado', async () => {
  const hist = [{ id: 'h1', text: 'meu nome e Maria Silva', direction: 'inbound', sender_type: 'contact', session_id: 'initial' }];
  const turnWithoutName = turnOf({ messages: [{ event_id: 'm1', text: 'quero agendar amanha' }] });
  const semantic = ({ refExtra = {}, slotsExtra = {} } = {}) => ({ primary_intent: 'booking_intent', services: [{ service_id: 'svc_a', role: 'booking_target', evidence_ids: ['h1'], ...refExtra }],
    slots: { ...slots, name_evidence_ids: ['h1'], ...slotsExtra } });
  const go = over => run({ semantic: semantic(over), extra: { availability, booking_authorization: bookingProof, session_evidence: hist, turn: turnWithoutName } });
  const sem = await go();
  assert.equal(sem.commercial_decision.status, 'ok', 'serviço e nome provados por mensagens da sessão, sem session_id');
  assert.equal(sem.commercial_decision.actions.create_reservation.allowed, true);
  assert.equal((await go({ refExtra: { session_id: '' }, slotsExtra: { session_id: '' } })).commercial_decision.status, 'ok', 'vazio equivale a ausente');
  assert.equal((await go({ refExtra: { session_id: 'initial' }, slotsExtra: { session_id: 'initial' } })).commercial_decision.status, 'ok', 'eco correto continua aceito');
  const otherService = (await go({ refExtra: { session_id: 'outra' } })).commercial_decision;
  assert.equal(otherService.status, 'refused');
  assert.ok(otherService.reason_codes.includes('SERVICE_SESSION_MISMATCH'));
  const otherName = (await go({ slotsExtra: { session_id: 'outra' } })).commercial_decision;
  assert.equal(otherName.status, 'refused');
  assert.ok(otherName.reason_codes.includes('NAME_SESSION_MISMATCH'));
  // evidência de outra sessão segue sem valer (não entra em sessionMessages)
  assert.equal((await run({ semantic: semantic(), extra: { availability, booking_authorization: bookingProof, session_evidence: [{ ...hist[0], session_id: 'outra' }], turn: turnWithoutName } })).commercial_decision.status, 'refused');
});

test('público: os fatos audience.* só saem quando o turno trata de elegibilidade (info_requests.topic=audience) ou há bloqueio de público', async () => {
  const settings = baseSettings();
  settings.business_facts.audience = { exclusive_to: 'female', allow_proxy_booking_for_female: true, policy: 'política oficial', invalid_name_message: 'Informe nome real', ineligible_booking_message: 'Público definido' };
  const audienceFacts = d => d.facts.filter(f => f.fact_id.startsWith('audience.'));
  const decide = async semantic => (await run({ settings, semantic })).commercial_decision;
  // turnos sem relação com elegibilidade: nenhum fato de público
  assert.equal(audienceFacts(await decide({ primary_intent: 'other', evidence_ids: [] })).length, 0, 'assunto fora do escopo (ex.: vaga de emprego)');
  assert.equal(audienceFacts(await decide({ primary_intent: 'ambiguous', conversation: { topic_change: false, requires_clarification: true } })).length, 0);
  assert.equal(audienceFacts(await decide({ primary_intent: 'info_inquiry', services: [ref('svc_a', 'asked_about')], info_requests: [{ topic: 'price', service_ids: ['svc_a'], evidence_ids: ['m1'] }] })).length, 0);
  assert.equal(audienceFacts(await decide({ primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots })).length, 0, 'pedido de disponibilidade para a própria cliente');
  // a cliente pergunta quem pode ser atendida: sinal semântico do Gemini
  const asked = await decide({ primary_intent: 'info_inquiry', info_requests: [{ topic: 'audience', service_ids: [], evidence_ids: ['m1'] }] });
  assert.equal(asked.status, 'ok');
  assert.deepEqual(audienceFacts(asked).map(f => [f.fact_id, f.value]), [['audience.exclusive_to', 'público feminino'], ['audience.policy', 'política oficial']]);
  assert.ok(asked.actions.present_information.topics.includes('audience'));
  // tenant sem política de público: o tópico não inventa fato
  const bare = (await run({ semantic: { primary_intent: 'info_inquiry', info_requests: [{ topic: 'audience', service_ids: [], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.equal(audienceFacts(bare).length, 0);
  // bloqueio de público: fatos + mensagem de bloqueio; bloqueio de nome não traz o público
  const booking = { primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots };
  const blocked = (await run({ settings, semantic: booking, extra: { availability, booking_authorization: { ...bookingProof, status: 'blocked_audience' } } })).commercial_decision;
  assert.ok(blocked.facts.some(f => f.fact_id === 'booking.block_message' && f.value === 'Público definido'));
  assert.equal(audienceFacts(blocked).length, 2);
  const name = (await run({ settings, semantic: booking, extra: { availability, booking_authorization: { ...bookingProof, status: 'blocked_real_name' } } })).commercial_decision;
  assert.ok(name.facts.some(f => f.fact_id === 'booking.block_message' && f.value === 'Informe nome real'));
  assert.equal(audienceFacts(name).length, 0);
});
test('informações genéricas e múltiplos serviços usam somente blocos aprovados suficientes', async () => {
  const settings = baseSettings();
  settings.approved_messages.catalog_prices.svc_sun = 30;
  settings.approved_messages.blocks.menu = { text: 'A R$ 10,00 B R$ 20,00 S R$ 30,00', service_ids: ['svc_a', 'svc_b', 'svc_sun'] };
  settings.approved_messages.blocks.blk_b = { text: 'B R$ 20,00', service_ids: ['svc_b'] };
  const request = (topic, service_ids) => ({ topic, service_ids, evidence_ids: ['m1'] });
  let d = (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [request('price', [])] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['menu']);
  d = (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [request('general_info', [])] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['menu']);
  delete settings.approved_messages.blocks.menu;
  d = (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [request('price', ['svc_a', 'svc_b'])] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys.sort(), ['blk_a', 'blk_b']);
});

test('orientações nunca autorizam bloco de preço inválido', async () => {
  const settings = baseSettings();
  settings.approved_messages.blocks.blk_prep.text = 'Preparo: R$ 999,00';
  settings.business_facts.service_guidance.g_ai.bring_message = 'blk_prep';
  for (const topic of ['preparation', 'what_to_bring', 'general_info']) {
    const semantic = { primary_intent: 'info_inquiry', info_requests: [{ topic, service_ids: ['svc_a'], evidence_ids: ['m1'] }] };
    const d = (await run({ settings, semantic })).commercial_decision;
    assert.ok(!d.approved_blocks.some(b => b.key === 'blk_prep'), topic);
    assert.ok(!d.actions.present_information.block_keys.includes('blk_prep'), topic);
  }
});

test('ambiguidade de serviço preserva informação independente e nomes reais das opções', async () => {
  const settings = baseSettings();
  settings.business_facts.locations = [{ id: 'u1', verified: true, name: 'Unidade Centro', city: 'Cidade', address: 'Rua 1' }, { id: 'u2', verified: false, city: 'Outra' }];
  const d = (await run({ settings, semantic: { primary_intent: 'ambiguous', ambiguities: [{ kind: 'service', candidate_service_ids: ['svc_a', 'svc_b'] }], conversation: { topic_change: false, requires_clarification: true }, info_requests: [{ topic: 'location', service_ids: [], evidence_ids: ['m1'] }, { topic: 'payment_terms', service_ids: [], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.deepEqual(d.ambiguous_references[0].candidates, [{ service_id: 'svc_a', name: 'A' }, { service_id: 'svc_b', name: 'B' }]);
  assert.ok(d.facts.some(f => f.fact_id === 'service.svc_b.name' && f.value === 'B' && f.source === 'tenant_service_catalog'));
  for (const id of ['location.u1.name', 'location.u1.city', 'location.u1.address', 'payment.deposit_percentage']) assert.ok(d.facts.some(f => f.fact_id === id), id);
  assert.ok(!d.facts.some(f => f.fact_id.startsWith('location.u2.')));
  delete settings.business_facts.locations[0].city;
  const missing = (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [{ topic: 'location', service_ids: [], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.ok(!missing.facts.some(f => f.fact_id === 'location.u1.city'));
});

test('blocos ausentes, empate e limite de composição não autorizam escolha parcial', async () => {
  const settings = baseSettings();
  const request = ids => ({ primary_intent: 'info_inquiry', info_requests: [{ topic: 'price', service_ids: ids, evidence_ids: ['m1'] }] });
  let d = (await run({ settings, semantic: request(['svc_a', 'svc_b']) })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, []);
  settings.approved_messages.blocks.blk_b = { text: 'B R$ 20,00', service_ids: ['svc_b'] };
  settings.approved_messages.blocks.blk_a2 = { text: 'A R$ 10,00', service_ids: ['svc_a'] };
  d = (await run({ settings, semantic: request(['svc_a', 'svc_b']) })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, []);
  assert.ok(d.actions.present_information.notes.includes('AMBIGUOUS_APPROVED_BLOCK'));
  delete settings.approved_messages.blocks.blk_a2;
  settings.approved_messages.catalog_prices.svc_sun = 30;
  settings.approved_messages.catalog_prices.svc_d = 40;
  settings.approved_messages.blocks.blk_s = { text: 'S R$ 30,00', service_ids: ['svc_sun'] };
  settings.approved_messages.blocks.blk_d = { text: 'D R$ 40,00', service_ids: ['svc_d'] };
  const catalogRows = [...catalog(), { external_id: 'svc_d', name: 'D', active: true, price: '40', metadata: {} }];
  d = (await run({ settings, catalogRows, semantic: request(['svc_a', 'svc_b', 'svc_sun', 'svc_d']) })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, []);
  for (const key of ['blk_a', 'blk_b', 'blk_s', 'blk_d']) delete settings.approved_messages.blocks[key];
  settings.approved_messages.blocks.pair1 = { text: 'A R$ 10,00 B R$ 20,00', service_ids: ['svc_a', 'svc_b'] };
  settings.approved_messages.blocks.pair2 = { text: 'S R$ 30,00 D R$ 40,00', service_ids: ['svc_sun', 'svc_d'] };
  d = (await run({ settings, catalogRows, semantic: request(['svc_a', 'svc_b', 'svc_sun', 'svc_d']) })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys.sort(), ['pair1', 'pair2']);
});

// Simulação de 26/11 com a mensagem real "Olá! Posso ter mais informações sobre isso? | Qual valores": a interpretação pediu
// esclarecimento (nenhum serviço citado) e a EXT descartou o pedido de valores; a cliente só recebeu "qual serviço?" sem o menu.
test('pedido genérico de valores com esclarecimento libera o menu geral aprovado; confiança baixa ou dúvida entre serviços não', async () => {
  const settings = baseSettings();
  settings.approved_messages.catalog_prices.svc_sun = 30;
  settings.approved_messages.blocks.menu = { text: 'A R$ 10,00 B R$ 20,00 S R$ 30,00', service_ids: ['svc_a', 'svc_b', 'svc_sun'] };
  const request = topic => ({ topic, service_ids: [], evidence_ids: ['m1'] });
  const clarify = { topic_change: false, requires_clarification: true };
  let d = (await run({ settings, semantic: { primary_intent: 'info_inquiry', confidence: 'medium', conversation: clarify, info_requests: [request('general_info'), request('price')] } })).commercial_decision;
  assert.ok(d.reason_codes.includes('CLARIFICATION_REQUIRED'), 'o esclarecimento continua pedido');
  assert.deepEqual(d.actions.present_information.block_keys, ['menu']);
  assert.ok(d.actions.present_information.topics.includes('price'));
  assert.equal(d.actions.check_availability.allowed, false);
  d = (await run({ settings, semantic: { primary_intent: 'ambiguous', confidence: 'medium', conversation: clarify, info_requests: [request('presentation')] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['menu'], 'apresentação genérica também');
  d = (await run({ settings, semantic: { primary_intent: 'info_inquiry', confidence: 'low', conversation: clarify, info_requests: [request('price')] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, [], 'confiança baixa: nada é liberado, como localização e pagamento');
  d = (await run({ settings, semantic: { primary_intent: 'info_inquiry', confidence: 'medium', conversation: clarify, services: [ref('svc_a', 'mentioned')], info_requests: [request('price')] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, [], 'com serviço citado e esclarecimento pedido, não troca pelo menu geral');
  d = (await run({ settings, semantic: { primary_intent: 'ambiguous', confidence: 'medium', ambiguities: [{ kind: 'date', candidate_service_ids: [] }], info_requests: [request('price')] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['menu'], 'dúvida que não é de serviço não impede o menu');
});

// Produção (02 a 07/12): "Qual é o preço do bronzeamento?" recebia o menu inteiro (bloco que cobre todo o catálogo), 56 vezes em
// 7 dias. Com business_facts.price_overview configurado, pergunta de preço sem serviço citado recebe o resumo: nome e preço do
// catálogo vivo para os serviços que o tenant escolheu, mais a oferta do menu completo. O menu continua para quem pede a lista.
const overviewSettings = () => {
  const settings = baseSettings();
  settings.approved_messages.catalog_prices.svc_sun = 30;
  settings.approved_messages.blocks.menu = { text: 'A R$ 10,00 B R$ 20,00 S R$ 30,00', service_ids: ['svc_a', 'svc_b', 'svc_sun'] };
  settings.business_facts.price_overview = { service_ids: ['svc_a', 'svc_b'] };
  return settings;
};
const generic = topic => ({ topic, service_ids: [], evidence_ids: ['m1'] });

test('preço sem serviço citado com resumo configurado: nome e preço dos serviços do resumo, sem o menu inteiro', async () => {
  const d = (await run({ settings: overviewSettings(), semantic: { primary_intent: 'info_inquiry', info_requests: [generic('price')] } })).commercial_decision;
  assert.equal(d.status, 'ok');
  assert.deepEqual(d.actions.present_information.block_keys, [], 'o menu inteiro não vai junto');
  assert.ok(d.reason_codes.includes('PRICE_OVERVIEW'));
  for (const [id, name, price] of [['svc_a', 'A', '10.00'], ['svc_b', 'B', '20.00']]) {
    assert.ok(d.facts.some(f => f.fact_id === 'service.' + id + '.name' && f.value === name));
    assert.ok(d.facts.some(f => f.fact_id === 'service.' + id + '.price' && f.value === price));
  }
  assert.ok(!d.facts.some(f => f.fact_id.startsWith('service.svc_sun.')), 'só os serviços escolhidos pelo tenant');
  assert.ok(d.facts.some(f => f.fact_id === 'price_overview.full_catalog_available' && f.value === 'true'), 'o menu completo pode ser oferecido');
  assert.equal(d.actions.present_information.allowed, true);
  assert.ok(d.actions.present_information.topics.includes('price'));
  assert.equal(d.actions.check_availability.allowed, false);
});

test('resumo de preço: pedido da lista (catalog) ou de informações gerais continua recebendo o menu completo', async () => {
  let d = (await run({ settings: overviewSettings(), semantic: { primary_intent: 'info_inquiry', info_requests: [generic('catalog')] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['menu']);
  assert.ok(!d.reason_codes.includes('PRICE_OVERVIEW'));
  d = (await run({ settings: overviewSettings(), semantic: { primary_intent: 'info_inquiry', info_requests: [generic('general_info'), generic('price')] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['menu'], 'o menu já responde os valores');
  assert.ok(!d.reason_codes.includes('PRICE_OVERVIEW'), 'sem resumo duplicado quando o menu vai');
  d = (await run({ settings: overviewSettings(), semantic: { primary_intent: 'info_inquiry', info_requests: [generic('price'), generic('catalog')] } })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['menu'], 'a ordem dos pedidos não importa');
  assert.ok(!d.reason_codes.includes('PRICE_OVERVIEW'));
});

test('resumo de preço: com esclarecimento pedido (caso de 26/11) a cliente recebe valores, não só "qual serviço?"', async () => {
  const d = (await run({ settings: overviewSettings(), semantic: { primary_intent: 'info_inquiry', confidence: 'medium',
    conversation: { topic_change: false, requires_clarification: true }, info_requests: [generic('price')] } })).commercial_decision;
  assert.ok(d.reason_codes.includes('CLARIFICATION_REQUIRED'));
  assert.ok(d.reason_codes.includes('PRICE_OVERVIEW'));
  assert.ok(d.facts.some(f => f.fact_id === 'service.svc_a.price'));
  const low = (await run({ settings: overviewSettings(), semantic: { primary_intent: 'info_inquiry', confidence: 'low',
    conversation: { topic_change: false, requires_clarification: true }, info_requests: [generic('price')] } })).commercial_decision;
  assert.ok(!low.reason_codes.includes('PRICE_OVERVIEW'), 'confiança baixa não libera nada');
});

test('resumo de preço: dúvida de preço entre serviços cujo único bloco é o menu inteiro recebe nome e preço dos candidatos', async () => {
  const semantic = { primary_intent: 'ambiguous', ambiguities: [{ kind: 'service', candidate_service_ids: ['svc_a', 'svc_b'] }], info_requests: [generic('price')] };
  let d = (await run({ settings: overviewSettings(), semantic })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, [], 'o menu cobre serviços que a cliente não citou');
  assert.ok(d.reason_codes.includes('PRICE_OVERVIEW'));
  assert.ok(d.facts.some(f => f.fact_id === 'service.svc_b.price' && f.value === '20.00'));
  // Bloco que cobre exatamente os candidatos continua sendo usado.
  const settings = overviewSettings();
  settings.approved_messages.blocks.common = { text: 'A R$ 10,00 e B R$ 20,00', service_ids: ['svc_a', 'svc_b'] };
  d = (await run({ settings, semantic })).commercial_decision;
  assert.deepEqual(d.actions.present_information.block_keys, ['common']);
  assert.ok(!d.reason_codes.includes('PRICE_OVERVIEW'));
});

test('resumo de preço inválido (serviço inativo ou sem preço) é apontado e mantém o comportamento anterior', async () => {
  const settings = overviewSettings();
  settings.business_facts.price_overview = { service_ids: ['svc_a', 'svc_off'] };
  const d = (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [generic('price')] } })).commercial_decision;
  assert.ok(d.config.issues.includes('PRICE_OVERVIEW_INVALID'));
  assert.deepEqual(d.actions.present_information.block_keys, ['menu']);
  assert.ok(!d.reason_codes.includes('PRICE_OVERVIEW'));
  // Sem configuração: igual ao anterior (menu geral).
  const plain = overviewSettings(); delete plain.business_facts.price_overview;
  const p = (await run({ settings: plain, semantic: { primary_intent: 'info_inquiry', info_requests: [generic('price')] } })).commercial_decision;
  assert.deepEqual(p.actions.present_information.block_keys, ['menu']);
  assert.ok(!p.config.issues.includes('PRICE_OVERVIEW_INVALID'));
});

test('baixa confiança global não libera localização ou pagamento', async () => {
  const settings = baseSettings(); settings.business_facts.locations = [{ id: 'u1', verified: true, address: 'Rua 1' }];
  const d = (await run({ settings, semantic: { primary_intent: 'ambiguous', confidence: 'low', ambiguities: [{ kind: 'service', candidate_service_ids: ['svc_a', 'svc_b'] }], conversation: { topic_change: false, requires_clarification: true }, info_requests: ['location', 'payment_terms'].map(topic => ({ topic, service_ids: [], evidence_ids: ['m1'] })) } })).commercial_decision;
  assert.ok(!d.facts.some(f => f.fact_id.startsWith('location.')));
  assert.deepEqual(d.actions.present_information.topics, []);
});

// Núbia, 22/11 e 27/11 08:10: "Olá! Posso ter mais informações sobre isso?" (anúncio) e o modelo listou um serviço sem nenhuma
// mensagem como prova. O contrato inteiro era recusado e a cliente ia para a equipe.
test('serviço sem evidência é ignorado: o pedido segue, sem o serviço presumido', async () => {
  const ask = { topic: 'presentation', service_ids: [], evidence_ids: ['m1'] };
  for (const services of [[{ service_id: 'svc_a', role: 'asked_about', evidence_ids: [] }], [{ service_id: 'svc_a', role: 'selected' }]]) {
    const d = (await run({ semantic: { primary_intent: 'info_inquiry', services, info_requests: [ask] } })).commercial_decision;
    assert.equal(d.status, 'ok', JSON.stringify(d.reason_codes));
    assert.deepEqual(d.services, []);
    assert.ok(d.reason_codes.includes('SERVICE_WITHOUT_EVIDENCE_IGNORED'));
  }
  // Intenção de agendar com o serviço presumido: nada é reservado nem consultado sem a escolha comprovada.
  const booking = (await run({ semantic: { primary_intent: 'booking_intent', services: [{ service_id: 'svc_a', role: 'booking_target', evidence_ids: [] }], slots } })).commercial_decision;
  assert.equal(booking.status, 'ok');
  assert.deepEqual(booking.services, []);
  assert.equal(booking.actions.create_reservation.allowed, false);
  assert.equal(booking.actions.check_availability.allowed, false);
  // Evidência inventada e serviço desconhecido continuam recusando o contrato.
  for (const bad of [{ service_id: 'svc_a', role: 'asked_about', evidence_ids: ['zzz'] }, { service_id: 'nao_existe', role: 'asked_about', evidence_ids: [] }]) {
    const d = (await run({ semantic: { primary_intent: 'info_inquiry', services: [bad], info_requests: [ask] } })).commercial_decision;
    assert.equal(d.status, 'refused');
  }
});

test('booking_rules libera políticas, taxas e regras de agendamento sem vazar chave Pix', async () => {
  const settings = baseSettings();
  settings.payment.pix_key = 'chave-teste';
  settings.payment.pix_holder = 'Titular Teste';
  settings.payment.accepted_payment_methods = ['pix', 'cartao'];
  settings.business_facts.fees = { horario_especial: 10 };
  settings.business_facts.policies = ['Agende um horário com antecedência.', 'Sinal de 50% para confirmação.'];

  const req ={ primary_intent: 'info_inquiry', info_requests: [{ topic: 'booking_rules', service_ids: [], evidence_ids: ['m1'] }] };
  const d = (await run({ settings, semantic: req })).commercial_decision;
  assert.equal(d.status, 'ok');
  assert.ok(d.actions.present_information.topics.includes('booking_rules'));
  const fact = id => d.facts.find(f => f.fact_id === id)?.value;
  assert.equal(fact('scheduling.enabled'), undefined, 'não deve emitir flag técnica scheduling.enabled');
  assert.equal(fact('payment.deposit_percentage'), '50');
  assert.equal(fact('payment.accepted_methods'), 'pix,cartao');
  assert.equal(fact('fee.horario_especial'), '10.00');
  assert.equal(fact('policy.0'), 'Agende um horário com antecedência.');
  assert.equal(fact('policy.1'), 'Sinal de 50% para confirmação.');
  assert.equal(fact('payment.pix_key'), undefined, 'booking_rules não deve expor chave Pix');
  assert.equal(fact('payment.pix_holder'), undefined);

  const clar = (await run({ settings, semantic: { ...req, confidence: 'medium', conversation: { topic_change: false, requires_clarification: true } } })).commercial_decision;
  assert.ok(clar.facts.some(f => f.fact_id === 'policy.0'));
  assert.ok(clar.facts.some(f => f.fact_id === 'payment.deposit_percentage' && f.value === '50'));

  const low = (await run({ settings, semantic: { ...req, confidence: 'low', conversation: { topic_change: false, requires_clarification: true } } })).commercial_decision;
  assert.ok(!low.facts.some(f => f.fact_id === 'policy.0'));
  assert.ok(!low.actions.present_information.topics.includes('booking_rules'));
});

// O bloco de regras vai literal na mesma mensagem: com as políticas também como fato, a cliente lia cada regra duas vezes, com
// redações diferentes ("a vaga pode ser cancelada" e "será considerado falta").
test('regra que já vai no bloco aprovado não sai de novo como fato; os números configurados continuam', async () => {
  const settings = baseSettings();
  Object.assign(settings.payment, { pix_key: 'chave-teste', pix_holder: 'Titular Teste', pix_institution: 'Banco Teste' });
  settings.business_facts.fees = { horario_especial: 10 };
  settings.business_facts.policies = ['Tolerância de 5 minutos.'];
  const topics = ['payment_terms', 'booking_rules'];
  const ask = async topic => (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [{ topic, service_ids: [], evidence_ids: ['m1'] }] } })).commercial_decision;
  const ids = d => d.facts.map(f => f.fact_id);
  settings.approved_messages.blocks.blk_regras = { text: 'Tolerância de 5 minutos. Taxa R$ 10,00. Chave: chave-teste. Nome: Titular Teste', service_ids: [], topics };
  for (const topic of topics) {
    const d = await ask(topic);
    assert.deepEqual(d.actions.present_information.block_keys, ['blk_regras'], topic);
    assert.ok(!ids(d).some(id => id.startsWith('policy.')), topic);
    assert.ok(!ids(d).includes('payment.pix_key') && !ids(d).includes('payment.pix_holder'), topic);
    for (const id of ['fee.horario_especial', 'payment.deposit_percentage']) assert.ok(ids(d).includes(id), topic + ': a auditoria confere o número por ' + id);
  }
  // Dado que o bloco não traz continua saindo como fato.
  assert.ok(ids(await ask('payment_terms')).includes('payment.pix_institution'));
  delete settings.approved_messages.blocks.blk_regras;
  for (const topic of topics) assert.ok(ids(await ask(topic)).includes('policy.0'), topic + ': sem bloco, a regra vem do fato');
});

test('o redator não recebe a política de público nem dado interno em turno que não trata disso', async () => {
  const settings = baseSettings();
  settings.handoff_rules = ['regra da V1'];
  settings.business_facts.audience = { exclusive_to: 'female', policy: 'política oficial' };
  const info = (await run({ settings, semantic: { primary_intent: 'info_inquiry', services: [ref('svc_a', 'asked_about')] } })).commercial_decision;
  assert.ok(!JSON.stringify(info).includes('política oficial'));
  for (const id of ['scheduling.block_minutes', 'config.handoff_rules.configured']) assert.ok(!info.facts.some(f => f.fact_id === id), id);
  // Com proposta de reserva, a política vai para a conferência da autorização.
  const booking = { primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots };
  assert.equal((await run({ settings, semantic: booking })).commercial_decision.actions.create_reservation.audience_policy.policy, 'política oficial');
  // Bloqueio de público sem mensagem própria: a política sai uma vez só.
  const blocked = (await run({ settings, semantic: booking, extra: { availability, booking_authorization: { ...bookingProof, status: 'blocked_audience' } } })).commercial_decision;
  assert.deepEqual(blocked.facts.filter(f => f.value === 'política oficial').map(f => f.fact_id), ['audience.policy']);
});

test('what_to_bring e preparation com serviço escolhido fazem fallback entre bring_message e before_message', async () => {
  const settings = baseSettings();
  settings.approved_messages.blocks.blk_solar = { text: 'Itens do sol', service_ids: [] };
  settings.approved_messages.blocks.blk_invalido = { text: 'Preparo R$ 999,00', service_ids: [] };
  settings.business_facts.service_guidance.g_human.bring_message = 'blk_solar';
  delete settings.business_facts.service_guidance.g_human.before_message;

  const d1 = (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [{ topic: 'what_to_bring', service_ids: ['svc_a'], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.ok(d1.actions.present_information.block_keys.includes('blk_prep'));

  const d2 = (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [{ topic: 'preparation', service_ids: ['svc_sun'], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.ok(d2.actions.present_information.block_keys.includes('blk_solar'));

  settings.business_facts.service_guidance.g_ai.before_message = 'blk_invalido';
  const d3 = (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [{ topic: 'what_to_bring', service_ids: ['svc_a'], evidence_ids: ['m1'] }] } })).commercial_decision;
  assert.ok(!d3.actions.present_information.block_keys.includes('blk_invalido'));
});

test('what_to_bring e preparation sem serviço escolhido emitem orientações por modalidade a partir de service_guidance e catálogo ativo', async () => {
  const settings = baseSettings();
  settings.approved_messages.blocks.blk_solar = { text: 'Itens do sol', service_ids: [] };
  settings.business_facts.service_guidance = {
    g_ai: { services: ['svc_a', 'svc_off'], bring: ['Toalha escura', 'Óculos'], before: ['Chegar 15 min antes'], before_message: 'blk_prep' },
    g_human: { services: ['svc_sun'], bring: ['Lençol', 'Protetor facial'], before: ['Pele limpa'], bring_message: 'blk_solar' },
  };

  const ask = topic => ({ primary_intent: 'info_inquiry', info_requests: [{ topic, service_ids: [], evidence_ids: ['m1'] }] });
  const d = (await run({ settings, semantic: ask('what_to_bring') })).commercial_decision;
  assert.ok(d.actions.present_information.notes.includes('SERVICE_REQUIRED'));
  assert.deepEqual(d.actions.present_information.block_keys, []);
  const fact = id => d.facts.find(f => f.fact_id === id)?.value;
  assert.equal(fact('guidance.g_ai.services'), 'A');
  assert.equal(fact('guidance.g_ai.bring'), 'Toalha escura; Óculos');
  assert.equal(fact('guidance.g_human.services'), 'S');
  assert.equal(fact('guidance.g_human.bring'), 'Lençol; Protetor facial');

  const clar = (await run({ settings, semantic: { ...ask('what_to_bring'), confidence: 'medium', conversation: { topic_change: false, requires_clarification: true } } })).commercial_decision;
  assert.ok(clar.facts.some(f => f.fact_id === 'guidance.g_ai.bring'));
  assert.ok(clar.facts.some(f => f.fact_id === 'guidance.g_human.bring'));

  const low = (await run({ settings, semantic: { ...ask('what_to_bring'), confidence: 'low', conversation: { topic_change: false, requires_clarification: true } } })).commercial_decision;
  assert.ok(!low.facts.some(f => f.fact_id.startsWith('guidance.')));

  delete settings.business_facts.service_guidance.g_human;
  const single = (await run({ settings, semantic: ask('preparation') })).commercial_decision;
  assert.ok(single.actions.present_information.block_keys.includes('blk_prep'));
});

// Caso real (04/12): "Teria duas vagas pra hoje? Bronze premium". O pedido para mais de uma pessoa virava pedido de uma só; a IA
// anunciava a equipe sem decisão e a auditoria barrava. A política de grupo é do tenant (business_facts.group_booking).
const groupAsk = (group_booking = { declared: true, evidence_ids: ['m1'] }) => ({ primary_intent: 'availability_request',
  services: [ref('svc_a', 'booking_target')], slots: { unit_id: 'u1', date: '2030-01-15', time: '', customer_name: '', evidence_ids: ['m1'], name_evidence_ids: [] }, group_booking });
const GROUP_POLICY = 'Duas clientes podem agendar juntas: cada uma com seu horário e seu sinal.';

test('pedido para mais de uma pessoa sem política de grupo do tenant vai para a equipe, sem consultar agenda', async () => {
  for (const group of [undefined, { mode: 'human', policy: GROUP_POLICY }, { mode: 'one_at_a_time', policy: '  ' }, { mode: 'outro' }]) {
    const settings = baseSettings();
    if (group) settings.business_facts.group_booking = group;
    const d = (await run({ settings, semantic: groupAsk() })).commercial_decision;
    assert.equal(d.status, 'ok');
    assert.ok(d.reason_codes.includes('GROUP_BOOKING_REQUESTED'));
    assert.deepEqual(d.actions.handoff, { required: true, reason: 'GROUP_BOOKING_REQUIRES_TEAM' });
    assert.equal(d.actions.check_availability.allowed, false);
    assert.equal(d.actions.check_availability.reason, 'GROUP_BOOKING_REQUIRES_TEAM');
    assert.equal(d.actions.create_reservation.allowed, false);
    assert.ok(!d.facts.some(f => f.fact_id === 'policy.group_booking'));
    assert.ok(d.evidence_used.includes('m1'));
    if (group?.mode === 'one_at_a_time') assert.ok(d.config.issues.includes('GROUP_BOOKING_POLICY_MISSING'));
  }
});

test('com política one_at_a_time, a regra do tenant vira fato e a agenda segue para uma pessoa por vez', async () => {
  const settings = baseSettings();
  settings.business_facts.group_booking = { mode: 'one_at_a_time', policy: GROUP_POLICY };
  const d = (await run({ settings, semantic: groupAsk() })).commercial_decision;
  assert.equal(d.status, 'ok');
  assert.ok(d.reason_codes.includes('GROUP_BOOKING_REQUESTED'));
  assert.equal(d.actions.handoff.required, false);
  assert.equal(d.actions.check_availability.allowed, true);
  assert.deepEqual(d.facts.find(f => f.fact_id === 'policy.group_booking'), { fact_id: 'policy.group_booking', value: GROUP_POLICY, source: 'business_facts.group_booking' });
});

// Caso real (04/12): "Teria duas vagas pra hoje? | Bronze premium" vinha com o serviço como interested. Sem escolha formal, a agenda
// não era consultada e a IA, sem horários reais, chegou a citar horário inventado (barrado pela auditoria, contingência).
const interestAsk = (services, extra = {}) => ({ primary_intent: 'availability_request', services,
  slots: { unit_id: 'u1', date: '2030-01-15', time: '', customer_name: '', evidence_ids: ['m1'], name_evidence_ids: [] }, ...extra });

test('um único serviço de interesse na mensagem atual, agendado pela IA, basta para consultar a agenda', async () => {
  const d = (await run({ semantic: interestAsk([ref('svc_a', 'interested')]) })).commercial_decision;
  assert.equal(d.actions.check_availability.allowed, true);
  assert.equal(d.actions.check_availability.params.service_id, 'svc_a');
  assert.equal(d.actions.handoff.required, false);
});

test('consulta por interesse não autoriza reserva: sem escolha formal, falta o serviço', async () => {
  const semantic = { primary_intent: 'booking_intent', services: [ref('svc_a', 'interested')], slots };
  const d = (await run({ semantic, extra: { availability, booking_authorization: bookingProof } })).commercial_decision;
  assert.equal(d.actions.check_availability.allowed, true);
  assert.equal(d.actions.create_reservation.allowed, false);
  assert.ok(d.actions.create_reservation.missing.includes('service'));
});

test('interesse ambíguo, antigo ou só em serviço sem agenda da IA não consulta a agenda', async () => {
  const two = (await run({ semantic: interestAsk([ref('svc_a', 'interested'), ref('svc_b', 'interested')]) })).commercial_decision;
  assert.equal(two.actions.check_availability.allowed, false);
  assert.ok(two.actions.check_availability.missing.includes('service'));
  const old = { session_evidence: [{ id: 'old', text: 'A', direction: 'inbound', sender_type: 'contact', session_id: 'initial' }] };
  const past = (await run({ semantic: interestAsk([{ service_id: 'svc_a', role: 'interested', evidence_ids: ['old'] }]), extra: old })).commercial_decision;
  assert.equal(past.actions.check_availability.allowed, false);
  const noResource = (await run({ semantic: interestAsk([ref('svc_b', 'interested')]) })).commercial_decision;
  assert.equal(noResource.actions.check_availability.allowed, false);
});

test('group_booking com evidência inventada ou malformado recusa; ausente ou false não muda a decisão', async () => {
  for (const ids of [['inventado'], ['m1', 'inventado']]) {
    const out = await run({ semantic: groupAsk({ declared: true, evidence_ids: ids }) });
    assert.equal(out.commercial_decision_status, 'refused');
  }
  assert.equal((await run({ semantic: groupAsk('sim') })).commercial_decision_status, 'refused');
  for (const group of [undefined, { declared: false, evidence_ids: [] }]) {
    const d = (await run({ semantic: { ...groupAsk(), group_booking: group } })).commercial_decision;
    assert.ok(!d.reason_codes.includes('GROUP_BOOKING_REQUESTED'));
    assert.equal(d.actions.handoff.required, false);
    assert.equal(d.actions.check_availability.allowed, true);
  }
});

// Produção (01 a 23/12): 11 dos 28 turnos recusados citavam, para grupo ou serviço anterior, só uma mensagem antiga da sessão. O
// turno inteiro era recusado e a cliente recebia a contingência, mesmo com o pedido atual comprovado.
const sessionPast = [{ id: 'old', text: 'somos duas, sempre faço com vocês', direction: 'inbound', sender_type: 'contact', session_id: 'initial' }];
const STALE_DECLARATIONS = [['group_booking', 'GROUP_BOOKING_WITHOUT_CURRENT_EVIDENCE_IGNORED'], ['previous_service', 'PREVIOUS_SERVICE_WITHOUT_CURRENT_EVIDENCE_IGNORED']];

test('grupo ou serviço anterior sem prova na mensagem atual é descartado com motivo: o resto do turno segue', async () => {
  for (const [field, code] of STALE_DECLARATIONS) for (const ids of [['old'], []]) {
    const semantic = { ...groupAsk(), group_booking: undefined, [field]: { declared: true, evidence_ids: ids } };
    const d = (await run({ semantic, extra: { session_evidence: sessionPast } })).commercial_decision;
    assert.equal(d.status, 'ok', field + ' ' + JSON.stringify(d.reason_codes));
    assert.ok(d.reason_codes.includes(code), field);
    assert.equal(d.semantic[field + '_declared'], false);
    assert.ok(!d.reason_codes.includes('GROUP_BOOKING_REQUESTED'));
    assert.equal(d.actions.check_availability.allowed, true, 'o pedido de horário da mensagem atual é atendido');
    assert.equal(d.actions.handoff.required, false);
  }
  // Com a mensagem atual entre as provas, a declaração vale como antes.
  const current = (await run({ semantic: { ...groupAsk(), previous_service: { declared: true, evidence_ids: ['old', 'm1'] } }, extra: { session_evidence: sessionPast } })).commercial_decision;
  assert.equal(current.actions.handoff.reason, 'PREVIOUS_SERVICE_CUSTOMER');
});

test('declaração descartada não abre reserva automática, e evidência inventada continua recusando o turno', async () => {
  const booking = { primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots };
  const oneAtATime = baseSettings();
  oneAtATime.business_facts.group_booking = { mode: 'one_at_a_time', policy: GROUP_POLICY };
  const proven = { availability, booking_authorization: bookingProof, session_evidence: sessionPast };
  assert.equal((await run({ semantic: booking, extra: proven })).commercial_decision.actions.create_reservation.allowed, true, 'controle: sem a declaração, reserva');
  for (const [field] of STALE_DECLARATIONS) for (const settings of [baseSettings(), oneAtATime]) {
    const semantic = { ...booking, [field]: { declared: true, evidence_ids: ['old'] } };
    const d = (await run({ settings, semantic, extra: proven })).commercial_decision;
    assert.equal(d.status, 'ok');
    assert.equal(d.actions.create_reservation.allowed, false, field);
    assert.equal(d.actions.create_reservation.reason, 'DECLARATION_NOT_CURRENT');
    assert.equal(d.actions.create_reservation.candidate, undefined, 'sem proposta, o CORE nem pede a autorização da reserva');
    assert.deepEqual(d.actions.handoff, { required: true, reason: 'DECLARATION_NOT_CURRENT' }, 'a equipe conclui, como já acontecia');
    for (const ids of [['inventado'], ['old', 'inventado']]) {
      const forged = (await run({ settings, semantic: { ...booking, [field]: { declared: true, evidence_ids: ids } }, extra: proven })).commercial_decision;
      assert.equal(forged.status, 'refused', field);
      assert.equal(forged.actions.create_reservation.allowed, false);
    }
  }
});

// Produção (01 a 23/12): perguntas sobre marquinha e fita foram para a contingência em 16 respostas. O tenant já tinha a resposta em
// service_guidance.<grupo>.answers, mas nenhum código a lia.
test('respostas do tenant por modalidade (answers) viram fato nas perguntas sobre o serviço, com ou sem bloco aprovado', async () => {
  const settings = baseSettings();
  settings.business_facts.service_guidance.g_ai.answers = ['Fazemos com ou sem detalhe.', '  '];
  settings.business_facts.service_guidance.g_human.answers = ['Pode escolher na hora.'];
  const ask = async (topic, service_ids, extra = {}) => (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [{ topic, service_ids, evidence_ids: ['m1'] }], ...extra } })).commercial_decision;
  const fact = (d, id) => d.facts.find(f => f.fact_id === id)?.value;
  for (const topic of ['general_info', 'presentation', 'preparation', 'what_to_bring']) {
    const d = await ask(topic, ['svc_a']);
    assert.ok(d.actions.present_information.block_keys.length, topic + ': o bloco aprovado continua indo');
    assert.equal(fact(d, 'guidance.g_ai.services'), 'A', topic);
    assert.equal(fact(d, 'guidance.g_ai.answers'), 'Fazemos com ou sem detalhe.', topic);
    assert.equal(fact(d, 'guidance.g_human.answers'), undefined, topic + ': só o grupo do serviço citado');
  }
  const generic = await ask('general_info', []);
  assert.equal(fact(generic, 'guidance.g_ai.answers'), 'Fazemos com ou sem detalhe.');
  assert.equal(fact(generic, 'guidance.g_human.answers'), 'Pode escolher na hora.');
  for (const topic of ['price', 'location', 'payment_terms', 'health_or_safety']) assert.equal(fact(await ask(topic, ['svc_a']), 'guidance.g_ai.answers'), undefined, topic);
  assert.equal(fact(await ask('general_info', ['svc_a'], { confidence: 'low' }), 'guidance.g_ai.answers'), undefined, 'confiança baixa não libera');
  assert.ok(!(await run({ semantic: { primary_intent: 'info_inquiry', info_requests: [{ topic: 'general_info', service_ids: ['svc_a'], evidence_ids: ['m1'] }] } })).commercial_decision.facts.some(f => f.fact_id.endsWith('.answers')), 'sem configuração, sem fato');
});

// Auditoria de 24/12: o tenant tinha cadastrado os cuidados posteriores (after) e o preparo (before) de modalidades sem bloco de preparo,
// mas o primeiro não era lido e o segundo sumia quando a lista do que levar respondia no lugar.
test('cuidados posteriores e preparo sem bloco próprio viram fato só para o serviço perguntado', async () => {
  const settings = baseSettings();
  settings.approved_messages.blocks.blk_solar = { text: 'Itens do sol', service_ids: [] };
  settings.business_facts.service_guidance = {
    g_ai: { services: ['svc_a'], before: ['Pele seca'], after: ['Sem banho por 8 horas', 'Evite suar'], before_message: 'blk_prep' },
    g_human: { services: ['svc_sun'], before: ['Chegar 15 min antes', 'Pele limpa'], bring_message: 'blk_solar' },
  };
  const ask = async (topic, service_ids) => (await run({ settings, semantic: { primary_intent: 'info_inquiry', info_requests: [{ topic, service_ids, evidence_ids: ['m1'] }] } })).commercial_decision;
  const fact = (d, id) => d.facts.find(f => f.fact_id === id)?.value;

  for (const topic of ['general_info', 'preparation']) {
    const d = await ask(topic, ['svc_a']);
    assert.equal(fact(d, 'guidance.g_ai.after'), 'Sem banho por 8 horas; Evite suar', topic);
    assert.equal(fact(d, 'guidance.g_ai.before'), undefined, topic + ': o bloco de preparo já responde');
  }
  for (const topic of ['price', 'presentation', 'what_to_bring']) assert.equal(fact(await ask(topic, ['svc_a']), 'guidance.g_ai.after'), undefined, topic);
  assert.equal(fact(await ask('general_info', []), 'guidance.g_ai.after'), undefined, 'sem serviço citado, não vai o cuidado de todas as modalidades');

  const sun = await ask('preparation', ['svc_sun']);
  assert.ok(sun.actions.present_information.block_keys.includes('blk_solar'), 'a lista do que levar continua indo');
  assert.equal(fact(sun, 'guidance.g_human.before'), 'Chegar 15 min antes; Pele limpa');
  assert.equal(fact(sun, 'guidance.g_ai.after'), undefined, 'só o grupo do serviço citado');
  assert.equal(fact(await ask('what_to_bring', ['svc_sun']), 'guidance.g_human.before'), undefined);
});

// Produção (01 a 23/12): 14 respostas reprovadas citavam fatos com valor técnico em inglês, que a auditoria compara com o texto em português.
test('estado técnico vira rótulo legível só no fato; a decisão continua com o valor técnico', async () => {
  const settings = baseSettings();
  settings.business_facts.service_guidance.g_human.home_service = { source: 'x', booking: 'human', available: true, price_status: 'confirm_with_team', nota: 'Texto do tenant' };
  const d = (await run({ settings, semantic: { primary_intent: 'info_inquiry', services: ['svc_a', 'svc_sun', 'svc_off'].map(id => ref(id, 'asked_about')) } })).commercial_decision;
  const fact = id => d.facts.find(f => f.fact_id === id)?.value;
  assert.deepEqual(d.services.map(s => s.schedulable_by), ['ai', 'human', 'none']);
  assert.equal(fact('service.svc_a.schedulable_by'), 'agendamento por este atendimento');
  assert.equal(fact('service.svc_sun.schedulable_by'), 'agendamento com a equipe');
  assert.equal(fact('service.svc_off.schedulable_by'), 'sem agendamento');
  assert.equal(fact('service.svc_sun.home_service.booking'), 'agendamento com a equipe');
  assert.equal(fact('service.svc_sun.home_service.price_status'), 'a confirmar com a equipe');
  assert.equal(fact('service.svc_sun.home_service.available'), 'true', 'booleano continua booleano: a auditoria já o trata');
  assert.equal(fact('service.svc_sun.home_service.nota'), 'Texto do tenant', 'valor desconhecido passa como o tenant escreveu');
});

test('nome recusado sem mensagem configurada pede o nome, sem cair na política de público', async () => {
  const settings = baseSettings();
  settings.business_facts.audience = { exclusive_to: 'female', policy: 'política oficial' };
  const booking = { primary_intent: 'booking_intent', services: [ref('svc_a', 'booking_target')], slots };
  const decide = async status => (await run({ settings, semantic: booking, extra: { availability, booking_authorization: { ...bookingProof, status } } })).commercial_decision;
  const name = await decide('blocked_real_name');
  assert.equal(name.actions.create_reservation.reason, 'BLOCKED_REAL_NAME');
  assert.deepEqual(name.actions.create_reservation.missing, ['full_name'], 'o redator recebe o dado que falta, como nos outros pedidos');
  assert.ok(!name.facts.some(f => f.fact_id === 'booking.block_message' || f.fact_id.startsWith('audience.')));
  // Bloqueio de público continua explicado pela política oficial.
  const audience = await decide('blocked_audience');
  assert.ok(audience.facts.some(f => f.fact_id === 'audience.policy' && f.value === 'política oficial'));
  assert.deepEqual(audience.actions.create_reservation.missing, []);
});

test('dois ou três serviços citados recebem as próprias fichas, não o menu completo', async () => {
  const settings = overviewSettings();
  settings.approved_messages.blocks.blk_b = { text: 'B R$ 20,00', service_ids: ['svc_b'] };
  const ask = async (topic, service_ids) => (await run({ settings, semantic: { primary_intent: 'comparison', info_requests: [{ topic, service_ids, evidence_ids: ['m1'] }] } })).commercial_decision;
  for (const topic of ['price', 'presentation']) {
    const d = await ask(topic, ['svc_a', 'svc_b']);
    assert.deepEqual(d.actions.present_information.block_keys, ['blk_a', 'blk_b'], topic);
    assert.deepEqual(d.approved_blocks.map(b => b.applies_to_service_ids), [['svc_a'], ['svc_b']]);
  }
  // Serviço sem ficha própria: nada parcial, o menu responde os dois.
  assert.deepEqual((await ask('price', ['svc_a', 'svc_sun'])).actions.present_information.block_keys, ['menu']);
  // Bloco que cobre exatamente os serviços pedidos vem antes das fichas, inclusive quando é o próprio menu.
  settings.approved_messages.blocks.blk_s = { text: 'S R$ 30,00', service_ids: ['svc_sun'] };
  assert.deepEqual((await ask('price', ['svc_a', 'svc_b', 'svc_sun'])).actions.present_information.block_keys, ['menu']);
  settings.approved_messages.blocks.common = { text: 'A R$ 10,00 e B R$ 20,00', service_ids: ['svc_a', 'svc_b'] };
  assert.deepEqual((await ask('price', ['svc_a', 'svc_b'])).actions.present_information.block_keys, ['common']);
});
