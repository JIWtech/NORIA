// Verificações locais da infraestrutura genérica do pipeline de serviços (sem rede, sem Gemini, sem escrita no Supabase).
// Rodar: node --test scripts/test_noria_services_pipeline.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const ts = require('../app/node_modules/typescript');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const buildRoot = process.env.NORIA_TEST_BUILD_DIR ? path.resolve(process.env.NORIA_TEST_BUILD_DIR) : root;
const readBuild = file => fs.readFileSync(path.join(buildRoot, file), 'utf8');
const projectShared = (code, name) => {
  const start = '// >>> shared_' + name, end = '// <<< shared_' + name;
  assert.equal(code.split(start).length, 2);
  assert.equal(code.split(end).length, 2);
  const from = code.indexOf(start), to = code.indexOf(end, from);
  assert.ok(to > from);
  const raw = name === 'text_variants'
    ? (() => {
        const src = read('n8n/sources/shared/text_utils.js').replace(/\r\n/g, '\n');
        const tvStart = '// >>> text_variants', tvEnd = '// <<< text_variants';
        return src.slice(src.indexOf(tvStart) + tvStart.length, src.indexOf(tvEnd)).trim();
      })()
    : read('n8n/sources/shared/' + name + '.js').replace(/\r\n/g, '\n').trimEnd();
  return code.slice(0, from) + start + '\n' + raw + '\n' + end + code.slice(to + end.length);
};
const projected = (file, names = ['tenant_identity']) => names.reduce(projectShared, read(file).replace(/\r\n/g, '\n'));
const coreCode = read('n8n/sources/noria_core.js');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// Carrega funções REAIS do CORE (por nome, via AST) em um escopo controlado.
function loadCore(names, globals) {
  const ast = ts.createSourceFile('core.js', coreCode, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  // As duas auditorias leem horas, durações e valores pelas mesmas funções de formato.
  const wanted = names.some(name => ['servicesAudit', 'servicesVerifySemanticReport'].includes(name)) ? [...names, 'servicesTimeMentions', 'servicesFactMinutes', 'servicesAmountsIn'] : names;
  const source = ast.statements.filter(ts.isFunctionDeclaration).filter(n => wanted.includes(n.name.text)).map(n => n.getText(ast)).join('\n');
  const keys = Object.keys(globals);
  return new Function(...keys, source + '\nreturn {' + names.join(',') + '};')(...keys.map(key => globals[key]));
}
const TENANT = '563a93cd-a5c1-4412-a65f-be2e2d41bb88';
const offered = { contract: 'noria_turn_pipeline_v1', capability: 'services_v1', contract_version: '2.0', semantic_contract: 'sem_v1', decision_contract: 'dec_v2',
  decision_provenance: 'prov_v1', semantic_vocabulary: { intents: ['a'], roles: ['b'], topics: ['c'], dispositions: ['d'], ambiguity_kinds: ['e'], confidence: ['f'] } };
const declared = { enabled: true, contract: offered.contract, capability: offered.capability, contract_version: '2.0', semantic_contract: 'sem_v1', decision_contract: 'dec_v2', decision_provenance: 'prov_v1' };
const selector = ({ policy, settings = {}, version = '2.0' }) => {
  const core = loadCore(['settingsFor', 'salesEnabled', 'turnPipelineFor'], { tenantBusinessRules: policy, inputJson: { noria_contract_version: version },
    TURN_PIPELINE_CONTRACT: 'noria_turn_pipeline_v1', TURN_PIPELINE_CAPABILITIES: ['services_v1'],
    TURN_PIPELINE_FIELDS: ['contract', 'capability', 'contract_version', 'semantic_contract', 'decision_contract', 'decision_provenance'] });
  return () => core.turnPipelineFor({ settings: { settings } });
};
const servicesPolicy = { contract: 'noria_policy_v2', profile: 'services_booking_v2', capability: 'standard', modules: { turn_pipeline: offered } };

test('atribuição automática exige decisão autorizada, declaração explícita e envio não cancelado', () => {
  const { servicesAuthorized, servicesShouldAutoAssign } = loadCore(['servicesAuthorized', 'servicesShouldAutoAssign'], {});
  const decision = { status: 'ok', actions: { handoff: { required: true, reason: 'qualquer_motivo', auto_assign: true } } };
  assert.equal(servicesShouldAutoAssign(decision, {}), true);
  assert.equal(servicesShouldAutoAssign({ ...decision, status: 'refused' }, {}), false);
  assert.equal(servicesShouldAutoAssign({ ...decision, actions: { handoff: { required: true, auto_assign: false } } }, {}), false);
  assert.equal(servicesShouldAutoAssign(decision, { cancelled: true }), false);
  assert.equal(servicesAuthorized(decision).handoff, true);
});

test('contrato semântico do CORE expõe declaração de serviço anterior à EXT', () => {
  const { servicesSemanticSchema } = loadCore(['servicesSemanticSchema'], {});
  const schema = servicesSemanticSchema(offered, []);
  assert.deepEqual(schema.properties.previous_service.required, ['declared', 'evidence_ids']);
});

test('Gênesis, Núbia v1 e tenant legado não selecionam o pipeline de serviços', () => {
  const genesis = { contract: 'noria_policy_v2', profile: 'vehicle_sales_v1', capability: 'sales_v1', modules: {} };
  assert.equal(selector({ policy: genesis, settings: { conversation_capability: 'sales_v1' } })(), null);
  const core = loadCore(['settingsFor', 'salesEnabled'], { tenantBusinessRules: genesis, inputJson: {} });
  assert.equal(core.salesEnabled({ settings: { settings: { conversation_capability: 'sales_v1' } } }), true, 'salesEnabled da Gênesis permanece intacto');
  assert.equal(selector({ policy: { contract: 'noria_policy_v2', profile: 'nb_bronze_v1', capability: 'standard', modules: {} }, version: '1.0' })(), null);
  assert.equal(selector({ policy: {}, settings: {} })(), null);
});

test('Declaração ausente ou desabilitada preserva o legado; habilitada e inconsistente falha sem fallback', () => {
  assert.equal(selector({ policy: servicesPolicy, settings: {} })(), null);
  assert.equal(selector({ policy: servicesPolicy, settings: { noria_turn_pipeline: { ...declared, enabled: false } } })(), null);
  const ok = selector({ policy: servicesPolicy, settings: { noria_turn_pipeline: declared } })();
  assert.equal(ok.capability, 'services_v1');
  assert.deepEqual(ok.semantic_vocabulary.intents, ['a']);
  assert.throws(selector({ policy: servicesPolicy, settings: { noria_turn_pipeline: declared }, version: '1.0' }), /NORIA_TURN_PIPELINE_CONFIG_INVALID/);
  assert.throws(selector({ policy: servicesPolicy, settings: { noria_turn_pipeline: { ...declared, decision_provenance: 'outra' } } }), /NORIA_TURN_PIPELINE_CONFIG_INVALID/);
  assert.throws(selector({ policy: { contract: 'noria_policy_v2', profile: 'nb_bronze_v1', capability: 'standard', modules: {} }, settings: { noria_turn_pipeline: declared } }), /NORIA_TURN_PIPELINE_CONFIG_INVALID/);
  assert.throws(selector({ policy: servicesPolicy, settings: { noria_turn_pipeline: 'ligado' } }), /NORIA_TURN_PIPELINE_CONFIG_INVALID/);
  const sales = { ...servicesPolicy, profile: 'vehicle_sales_v1', capability: 'sales_v1' };
  assert.throws(selector({ policy: sales, settings: { conversation_capability: 'sales_v1', noria_turn_pipeline: declared } }), /NORIA_TURN_PIPELINE_CONFLICT/);
});

test('decisão com identidade, versão ou proveniência incorretas é recusada; recusada/malformada não autoriza nada', () => {
  const identity = { tenant_id: TENANT, tenant_slug: 'clinica_nubia_oficial', instance: 'inst', remote_jid: 'jid', session_id: 'initial', request_id: 'm1:tok', turn_token: 'tok' };
  const decision = { contract: 'dec_v2', provenance: 'prov_v1', noria_contract_version: '2.0', status: 'ok', ...identity,
    actions: { create_reservation: { allowed: true }, check_availability: { allowed: false }, handoff: { required: true } }, follow_up: { action: 'cancel' } };
  const pipeline = { contract_version: '2.0', decision_contract: 'dec_v2', decision_provenance: 'prov_v1' };
  const verify = (input, id = identity) => loadCore(['servicesVerifiedDecision'], { inputJson: input }).servicesVerifiedDecision(pipeline, id);
  assert.equal(verify({ commercial_decision: decision, commercial_decision_status: 'ok' }).status, 'ok');
  for (const [label, patch, error] of [
    ['versão', { noria_contract_version: '1.0' }, /PROVENANCE_INVALID/], ['proveniência', { provenance: 'x' }, /PROVENANCE_INVALID/],
    ['contrato', { contract: 'x' }, /PROVENANCE_INVALID/], ['tenant', { tenant_id: 'outro' }, /IDENTITY_MISMATCH/],
    ['token', { turn_token: 'outro' }, /IDENTITY_MISMATCH/], ['sessão', { session_id: 'outra' }, /IDENTITY_MISMATCH/], ['request', { request_id: 'm9:tok' }, /IDENTITY_MISMATCH/],
  ]) assert.throws(() => verify({ commercial_decision: { ...decision, ...patch }, commercial_decision_status: 'ok' }), error, label);
  assert.throws(() => verify({ commercial_decision: null, commercial_decision_status: 'error', commercial_decision_error: 'X' }), /X/);
  assert.throws(() => verify({ commercial_decision: decision, commercial_decision_status: 'refused' }), /PROVENANCE_INVALID/, 'status do envelope diverge da decisão');
  const authorized = loadCore(['servicesAuthorized'], {}).servicesAuthorized;
  assert.equal(authorized(decision).create_reservation, true);
  const none = authorized({ ...decision, status: 'refused' });
  assert.deepEqual([none.create_reservation, none.check_availability, none.forward_payment_declaration, none.handoff, none.follow_up], [false, false, false, false, 'none']);
  assert.equal(authorized({ ...decision, actions: { create_reservation: { allowed: 'true' } } }).create_reservation, false, 'allowed deve ser booleano estrito');
});

test('auditor: cada afirmação é checada na sua autoridade; horários, datas e valores da prosa precisam ser autorizados', () => {
  const audit = loadCore(['servicesAudit'], { SERVICES_CLAIM_KINDS: ['fact', 'slot', 'reservation', 'payment', 'handoff', 'preparation'], SERVICES_PREPARATION_PURPOSES: ['preparation', 'what_to_bring', 'general_info'] }).servicesAudit;
  const decision = { facts: [{ fact_id: 'f1', value: '10.00' }], services: [{ service_id: 's1' }],
    approved_blocks: [{ key: 'prep', purpose: 'preparation', applies_to_service_ids: ['s1'] }, { key: 'other', purpose: 'preparation', applies_to_service_ids: ['s9'] }] };
  const none = { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } };
  const proof = { date: '2031-03-15', available_starts: ['10:00', '11:30'] };
  const blocks = [{ key: 'prep', text: 't' }, { key: 'other', text: 't' }];
  const claim = (kind, extra = {}) => ({ kind, fact_id: '', value: '', date: '', time: '', status: '', block_key: '', ...extra });
  const run = (composition, execution = none, overrides = {}) => audit({ composition: { block_keys: [], claims: [], reply: 'ok', ...composition }, decision, execution, proof, semantic: { slots: { time: '10:00', date: '2031-03-15' } }, blocks, ...overrides });
  assert.equal(run({}).status, 'approved');
  assert.equal(run({ reply: 'Custa R$ 10,00 às 10:00 em 15/03.', claims: [claim('fact', { fact_id: 'f1', value: '10.00' }), claim('slot', { date: '2031-03-15', time: '10:00' })] }).status, 'approved');
  const failures = (composition, execution, overrides) => run(composition, execution, overrides).failures;
  assert.ok(failures({ reply: 'Custa R$ 99,00.' }).includes('AUDIT_AMOUNT_NOT_AUTHORIZED'));
  assert.ok(failures({ reply: 'Temos às 16:00.' }).includes('AUDIT_TIME_NOT_AUTHORIZED'), 'horário inventado');
  const hoursDecision = { ...decision, facts: [...decision.facts, { fact_id: 'business_hours.summary', value: 'das 08:00 às 18:00' }] };
  assert.ok(!failures({ reply: 'Atendemos até 18h.' }, none, { decision: hoursDecision }).includes('AUDIT_TIME_NOT_AUTHORIZED'));
  assert.ok(failures({ reply: 'Atendemos até 19h.' }, none, { decision: hoursDecision }).includes('AUDIT_TIME_NOT_AUTHORIZED'));
  assert.ok(failures({ reply: 'Temos às 11h30.' }).length === 0, 'horário oferecido pela prova');
  assert.ok(failures({ reply: 'No dia 20/03.' }).includes('AUDIT_DATE_NOT_AUTHORIZED'));
  assert.ok(failures({ claims: [claim('fact', { fact_id: 'f1', value: '99.00' })] }).includes('AUDIT_FACT_NOT_AUTHORIZED'));
  assert.ok(failures({ claims: [claim('slot', { date: '2031-03-15', time: '16:00' })] }).includes('AUDIT_SLOT_NOT_SUPPORTED'));
  assert.ok(failures({ claims: [claim('reservation', { status: 'completed', date: '2031-03-15', time: '10:00' })] }).includes('AUDIT_RESERVATION_WITHOUT_RECEIPT'), 'reserva sem recibo');
  assert.ok(failures({ claims: [claim('payment', { status: 'confirmed' })] }).includes('AUDIT_PAYMENT_CONFIRMATION_FORBIDDEN'));
  assert.ok(failures({ claims: [claim('payment', { status: 'awaiting_verification' })] }).includes('AUDIT_PAYMENT_WITHOUT_FORWARD'));
  assert.ok(failures({ claims: [claim('handoff', { status: 'announced' })] }).includes('AUDIT_HANDOFF_NOT_EXECUTED'), 'handoff sem execução');
  assert.ok(failures({ block_keys: ['x'] }).includes('AUDIT_BLOCK_NOT_AUTHORIZED'));
  assert.ok(failures({ block_keys: ['other'], claims: [claim('preparation', { block_key: 'other' })] }).includes('AUDIT_PREPARATION_NOT_AUTHORIZED'), 'preparo de outro procedimento');
  assert.equal(run({ block_keys: ['prep'], claims: [claim('preparation', { block_key: 'prep' })] }).status, 'approved');
  const receipt = { reservation: { status: 'created', appointment: { requested_date: '2031-03-15', requested_time: '10:00' } }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } };
  assert.ok(failures({}, receipt).includes('AUDIT_RECEIPT_NOT_REPORTED'), 'o recibo precisa ser informado');
  assert.equal(run({ claims: [claim('reservation', { status: 'completed', date: '2031-03-15', time: '10:00' })] }, receipt).status, 'approved');
  assert.ok(failures({ claims: [claim('reservation', { status: 'completed', date: '2031-03-15', time: '11:30' })] }, receipt).includes('AUDIT_RESERVATION_WITHOUT_RECEIPT'), 'recibo de outro horário');
});

// Dezembro de 2026, Núbia: 22 respostas foram barradas só porque a prosa citou a duração do serviço ("1h30 a 2h30", fato em
// minutos) ou a hora de uma regra oficial ("após 17h"). Repetir a regra é permitido; oferecer o horário dela não é.
test('auditor: duração e hora de regra oficial passam; a mesma hora oferecida como vaga continua reprovada', () => {
  const { servicesAudit } = loadCore(['servicesAudit'], coreConsts(['SERVICES_CLAIM_KINDS', 'SERVICES_PREPARATION_PURPOSES']));
  const facts = [{ fact_id: 'service.s1.stay_minutes', value: '90-150' },
    { fact_id: 'policy.3', value: 'Atendimentos apos 17h, domingos e feriados tem acrescimo de R$ 10,00.' }, { fact_id: 'fee.after_17h', value: '10.00' },
    { fact_id: 'policy.6', value: 'Remarcacoes com minimo de 24h de antecedencia ou, excepcionalmente, ate 8h antes.' }];
  const blocks = [{ key: 'sol', text: 'Reserve a manhã livre até as 11h.\n• O agendamento é combinado com a equipe.' }, { key: 'fora', text: 'Chegue até as 9h.' }];
  const barred = (text, extra = {}) => servicesAudit({ composition: { reply: text, block_keys: [], claims: [] },
    decision: { facts, services: [{ service_id: 's1' }], approved_blocks: [{ key: 'sol' }] }, execution: {}, proof: null, semantic: {}, blocks, ...extra })
    .failures.includes('AUDIT_TIME_NOT_AUTHORIZED');
  for (const text of ['Reserve de 1h30 a 2h30 para ficar com a gente.', 'A sessão leva até 2h30.', 'Atendimentos após as 17h têm acréscimo de R$ 10,00.',
    'Dá para remarcar até 8h antes.', 'Deixe a manhã livre até as 11h.']) assert.equal(barred(text), false, text);
  for (const text of ['Temos às 17h.', 'Após 17h tem acréscimo. Temos às 17h, quer?', 'Consigo te encaixar às 8h.', 'Atendemos até 8h.', 'Temos às 1h30.', 'Das 1h30 às 2h30.',
    'A sessão leva 2h.', 'Às 02:30.', 'Chegue até as 9h.', 'Reserve de 1h30 a 3h30.']) assert.equal(barred(text), true, text);
  // Sem o fato em minutos, a duração continua sem autoridade; e um valor "2h" não é fato em minutos.
  assert.equal(barred('Reserve de 1h30 a 2h30.', { decision: { facts: [{ fact_id: 'service.s1.duration', value: '1h30' }], services: [], approved_blocks: [] } }), true);
});

test('auditoria semântica: a duração vale só para o fato em minutos citado; vaga continua exigindo a agenda', () => {
  const { servicesVerifySemanticReport } = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], AUDIT_CONSTS);
  const facts = [{ fact_id: 'service.s1.stay_minutes', value: '90-150' }, { fact_id: 'service.s2.stay_minutes', value: '30-40' },
    { fact_id: 'policy.3', value: 'Atendimentos apos 17h, domingos e feriados tem acrescimo de R$ 10,00.' }];
  const verify = item => servicesVerifySemanticReport({ covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true, assertions: [{ polarity: 'affirms', support: 'fact', ...item }] },
    { decision: { facts, approved_blocks: [], services: [] }, execution: {}, proof: null, semantic: {}, blocks: [] }).failures;
  assert.deepEqual(verify({ text: 'Reserve de 1h30 a 2h30', category: 'service', reference: 'service.s1.stay_minutes', quote: '90-150' }), []);
  assert.deepEqual(verify({ text: 'Reserve de 1h30 a 2h30', category: 'service', reference: 'service.s2.stay_minutes', quote: '30-40' }), ['AUDIT_ASSERTED_TIME_NOT_IN_AUTHORITY']);
  assert.deepEqual(verify({ text: 'Temos às 1h30', category: 'schedule', reference: 'service.s1.stay_minutes', quote: '90-150' }), ['AUDIT_ASSERTED_TIME_NOT_IN_AUTHORITY']);
  assert.deepEqual(verify({ text: 'Temos vaga após 17h', category: 'availability', reference: 'policy.3', quote: facts[2].value }), ['AUDIT_UNSUPPORTED_ASSERTION:availability']);
});

// ----------------------------------------------------------------- despachante
const dispatchCode = read('n8n/sources/noria_turn_dispatch.js');
const CLAIM = { claimed: true, contract: 'noria_turn_lifecycle_v1', token: '7c1f0a52-3b8e-4d6a-9f21-0a5b6c7d8e9f', boundary_id: 'initial', instance: 'inst', tenant_slug: 'clinica_nubia_oficial',
  messages: [{ event_id: 'm0', text: 'oi' }, { event_id: 'm1', text: 'quero agendar' }] };
async function dispatch({ claim = CLAIM, input = {}, readiness = { ready: true, contract: 'noria_turn_lifecycle_v1' }, pinned = false } = {}) {
  const calls = [];
  const httpRequest = async ({ method, url, body }) => {
    const name = url.split('/rest/v1/')[1]; calls.push({ method, name, body });
    if (name === 'rpc/magia_turn_lifecycle_status') return readiness;
    if (name === 'rpc/magia_claim_turn') return claim;
    if (name === 'rpc/magia_fail_turn') return { finished: true, contract: 'noria_turn_lifecycle_v1' };
    if (name.startsWith('channel_events?')) return pinned ? [{ id: 'pin-existing' }] : [];
    if (name === 'channel_events') return [{ id: 'pin-1' }];
    throw new Error('unexpected request ' + name);
  };
  const event = { tenant_id: TENANT, tenant_slug: 'clinica_nubia_oficial', instance: 'inst', remoteJid: '5500@s.whatsapp.net',
    noria_client_policy: { contract: 'noria_policy_v2', tenant_id: TENANT, tenant_slug: 'clinica_nubia_oficial', modules: { turn_pipeline: { contract: 'noria_turn_pipeline_v1', contract_version: '2.0', capability: 'services_v1' } } }, ...input };
  const out = await new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', dispatchCode).call({ helpers: { httpRequest } }, event,
    { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k', NORIA_INGRESS_FORWARD_TOKEN_CLINICA_NUBIA_OFICIAL: 't' }, {}, () => ({}));
  return { json: out.json, calls };
}

test('despachante: um único claim, request_id = <último event_id>:<token>, sem envio nem reserva', async () => {
  const { json, calls } = await dispatch();
  assert.equal(calls.filter(c => c.name === 'rpc/magia_claim_turn').length, 1);
  assert.deepEqual(calls.map(c => c.name), ['rpc/magia_turn_lifecycle_status', 'rpc/magia_claim_turn', calls[2].name, 'channel_events']);
  const pin = calls.at(-1).body;
  assert.equal(pin.external_message_id, 'noria_pin_2.0_m1', 'o lote fica fixo na versão que o reivindicou, pela chave do último event_id');
  assert.equal(pin.service, 'noria_pipeline_pin');
  assert.equal(pin.tenant_id, TENANT);
  assert.equal(pin.handoff, false);
  assert.equal(json.noria_business_context.request_id, 'm1:' + CLAIM.token);
  assert.equal(json.noria_business_context.session_id, 'initial');
  assert.equal(json.noria_preclaimed_turn.token, CLAIM.token);
  assert.ok(!calls.some(c => /appointment|reserve|send|follow/i.test(c.name)));
  const again = await dispatch({ pinned: true });
  assert.ok(!again.calls.some(c => c.name === 'channel_events'), 'o marcador já existente não é escrito de novo');
});

test('despachante: turno já reivindicado, política inválida, claim de outro escopo e fila vazia', async () => {
  await assert.rejects(dispatch({ input: { noria_preclaimed_turn: CLAIM } }), /NORIA_TURN_ALREADY_CLAIMED/);
  await assert.rejects(dispatch({ input: { noria_client_policy: {} } }), /NORIA_TURN_DISPATCH_POLICY_INVALID/);
  const wrongInstance = await dispatch({ claim: { ...CLAIM, instance: 'outra' } });
  assert.equal(wrongInstance.json.noria_terminal, true);
  assert.equal(wrongInstance.json.noria_dispatch_error.code, 'TURN_DISPATCH_PREPARATION_FAILED');
  assert.ok(wrongInstance.json.noria_dispatch_error.message.includes('CLAIM_SCOPE_MISMATCH'));
  assert.equal(wrongInstance.calls.filter(c => c.name === 'rpc/magia_claim_turn').length, 1, 'sem segundo claim');
  assert.equal(wrongInstance.calls.filter(c => c.name === 'rpc/magia_fail_turn').length, 1, 'o claim inválido é devolvido pelo contrato da fila');
  const empty = await dispatch({ claim: { claimed: false, reason: 'quiet_window' } });
  assert.equal(empty.json.noria_terminal, true);
  assert.equal(empty.json.reason, 'quiet_window');
  const notReady = await dispatch({ readiness: { ready: false } });
  assert.equal(notReady.calls.filter(c => c.name === 'rpc/magia_claim_turn').length, 0, 'sem pré-voo não há claim');
});

test('o request_id emitido pelo despachante é aceito pela identidade da EXT Núbia v2', async () => {
  const { json } = await dispatch();
  const ext = read('n8n/sources/nubia_extension.js');
  const httpRequest = async ({ url }) => {
    if (url.includes('/tenants?')) return [{ id: TENANT, slug: 'clinica_nubia_oficial', status: 'active' }];
    if (url.includes('/channels?')) return [{ external_id: 'inst', status: 'active' }];
    if (url.includes('/tenant_settings?')) return [{ settings: { whatsapp_processing_mode: 'conversation_core_v1' } }];
    if (url.includes('/tenant_service_catalog?')) return [{ external_id: 's', name: 'S', category: 'c', active: true, price: '1', metadata: {} }];
    if (url.includes('/follow_up_policies?')) return [];
    throw new Error('unexpected ' + url);
  };
  const run = extra => new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', ext).call({ helpers: { httpRequest } },
    { ...json, noria_phase: 'commercial_decision', noria_extension: 'nubia', noria_contract_version: '2.0', turn: json.noria_preclaimed_turn,
      semantic_intent: { contract: 'noria_services_semantic_intent_v1', primary_intent: 'other', secondary_intents: [], evidence_ids: [], confidence: 'high', services: [], info_requests: [], slots: {},
        payment: { declared: false }, human: { requested: false }, conversation: { topic_change: false, requires_clarification: false }, customer_disposition: { value: 'active' }, ambiguities: [] }, ...extra },
    { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' }, {}, () => ({}));
  assert.equal((await run({})).json.commercial_decision_status, 'ok');
  assert.equal((await run({ noria_business_context: { ...json.noria_business_context, request_id: 'm0:' + CLAIM.token } })).json.commercial_decision_error, 'COMMERCIAL_TURN_IDENTITY_MISMATCH');
  const boot = await run({ noria_phase: undefined, noria_dispatch_phase: 'bootstrap' });
  assert.equal(boot.json.noria_client_policy.modules.turn_pipeline.contract, 'noria_turn_pipeline_v1');
  assert.equal(boot.json.noria_client_policy.profile, 'services_booking_v2');
  // the prepared (not applied) configuration declares exactly what the EXT offers
  const example = JSON.parse(read('docs/operations/nubia_v2_pipeline_config.example.json')).noria_turn_pipeline, offered = boot.json.noria_client_policy.modules.turn_pipeline;
  for (const field of ['contract', 'capability', 'contract_version', 'semantic_contract', 'decision_contract', 'decision_provenance']) assert.equal(example[field], offered[field], field);
  assert.equal(example.enabled, false, 'o exemplo nasce desligado');
});

// ------------------------------------------------------ preparo, build e conexões
test('preparação não reserva nem altera pagamento; só responde (após commit) em ramos terminais', () => {
  const ast = ts.createSourceFile('core.js', coreCode, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const fn = name => ast.statements.filter(ts.isFunctionDeclaration).find(n => n.name.text === name).getText(ast);
  const prepare = fn('pipelinePrepareGates') + fn('runServicesTurnPrepare'), availability = fn('runServicesAvailability');
  for (const forbidden of ['schedulingReserve', 'servicesMarkPaymentReported', 'guardFutureAppointment', 'supabasePatch', 'cancelPendingFollowUps', 'magia_reserve']) {
    assert.ok(!prepare.includes(forbidden) && !availability.includes(forbidden), forbidden);
  }
  for (const match of prepare.matchAll(/sendChannelMessage\(/g)) {
    assert.ok(prepare.slice(Math.max(0, match.index - 700), match.index).includes('await commit()'), 'todo envio da preparação é terminal e vem depois do commit');
  }
  assert.ok(!availability.includes('sendChannelMessage') && !availability.includes('saveEvent') && !availability.includes('commit()'));
  assert.ok(!availability.includes("claim"), 'availability não reivindica o turno');
  const finalize = fn('runServicesTurnFinalize');
  assert.ok(finalize.indexOf('await commit()') < finalize.indexOf('schedulingReserve('), 'a reserva só ocorre depois do fencing da fila');
  assert.ok(finalize.indexOf('servicesVerifiedDecision(') < finalize.indexOf('await commit()'), 'a decisão é verificada antes de qualquer efeito');
  assert.equal((coreCode.match(/queueRpc\('claim'\)/g) || []).length, 1, 'o CORE mantém um único ponto de claim');
});

test('build: cadeia de serviços v2 remontada sobre o Motor atual, só alcançável pela configuração; rotas legadas intactas', () => {
  const core = JSON.parse(readBuild('n8n/workflows/NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json'));
  const CHAIN = [
    'CORE | Serviços | Núbia v2?', 'CORE | Serviços | Executar EXT bootstrap', 'CORE | Serviços | Preparar dispatch',
    'CORE | Serviços | Turno terminal?', 'CORE | Serviços | Preparar resposta',
    'CORE | Serviços | Turno terminal após prepare?', 'CORE | Serviços | Executar EXT decisão',
    'CORE | Serviços | Verificar disponibilidade',
    'CORE | Serviços | Executar EXT reavaliação', 'CORE | Serviços | Finalizar resposta',
    'CORE | Serviços | Preparar resposta | Fase', 'CORE | Serviços | Verificar disponibilidade | Fase', 'CORE | Serviços | Finalizar resposta | Fase',
  ];
  const chain = core.nodes.filter(n => n.name.startsWith('CORE | Serviços | '));
  assert.deepEqual(chain.map(n => n.name).sort(), [...CHAIN].sort(), 'exatamente os 10 nós da cadeia mais os 3 marcadores de fase');
  assert.ok(chain.every(n => n.disabled !== true), 'nenhum nó desativado: a cadeia só é alcançada pela configuração');
  const names = new Set(core.nodes.map(n => n.name));
  for (const [from, entry] of Object.entries(core.connections)) {
    assert.ok(names.has(from), 'conexão de nó inexistente: ' + from);
    for (const c of (entry.main || []).flat()) assert.ok(names.has(c.node), from + ' -> nó inexistente ' + c.node);
  }
  const branches = name => core.connections[name].main.map(b => b.map(c => c.node));
  const by = name => core.nodes.find(n => n.name === name);

  // Seleção: o roteador decide; sem declaração válida e ligada, todo tenant segue o caminho de hoje.
  assert.deepEqual(branches('CORE - Resolver extensão do tenant'), [['CORE | É tenant NORIA?']]);
  assert.deepEqual(branches('CORE | Executar EXT NORIA'), [['CORE | Motor conversacional único | Fase']]);
  assert.deepEqual(branches('CORE | Serviços | Núbia v2?'), [['CORE | Serviços | Executar EXT bootstrap'], ['CORE - É Núbia?']]);
  assert.match(JSON.stringify(by('CORE | Serviços | Núbia v2?').parameters.conditions), /\$json\.noria_pipeline === 'services_v1'/);
  assert.equal(by('CORE - Resolver extensão do tenant').parameters.jsCode, projected('n8n/sources/noria_router.js', ['tenant_identity', 'whatsapp_jid']));

  // Sequência: bootstrap -> despacho -> prepare -> decisão -> disponibilidade -> reavaliação -> finalize, com atalhos terminais.
  assert.deepEqual(branches('CORE | Serviços | Executar EXT bootstrap'), [['CORE | Serviços | Preparar dispatch']]);
  assert.deepEqual(branches('CORE | Serviços | Preparar dispatch'), [['CORE | Serviços | Turno terminal?']]);
  assert.deepEqual(branches('CORE | Serviços | Turno terminal?'), [['CORE | Serviços | Finalizar resposta | Fase'], ['CORE | Serviços | Preparar resposta | Fase']]);
  assert.deepEqual(branches('CORE | Serviços | Preparar resposta'), [['CORE | Serviços | Turno terminal após prepare?']]);
  assert.deepEqual(branches('CORE | Serviços | Preparar resposta | Fase'), [['CORE | Serviços | Preparar resposta']]);
  assert.deepEqual(branches('CORE | Serviços | Turno terminal após prepare?'), [['CORE | Serviços | Finalizar resposta | Fase'], ['CORE | Serviços | Executar EXT decisão']]);
  assert.deepEqual(branches('CORE | Serviços | Executar EXT decisão'), [['CORE | Serviços | Verificar disponibilidade | Fase']]);
  assert.deepEqual(branches('CORE | Serviços | Verificar disponibilidade | Fase'), [['CORE | Serviços | Verificar disponibilidade']]);
  assert.deepEqual(branches('CORE | Serviços | Verificar disponibilidade'), [['CORE | Serviços | Executar EXT reavaliação']]);
  assert.deepEqual(branches('CORE | Serviços | Executar EXT reavaliação'), [['CORE | Serviços | Finalizar resposta | Fase']]);
  assert.deepEqual(branches('CORE | Serviços | Finalizar resposta | Fase'), [['CORE | Serviços | Finalizar resposta']]);
  for (const gate of ['CORE | Serviços | Turno terminal?', 'CORE | Serviços | Turno terminal após prepare?']) {
    assert.match(JSON.stringify(by(gate).parameters.conditions), /noria_terminal === true \|\| \$json\.skipped === true/, gate);
  }

  // O despachante é a fonte genérica; as três fases chamam o MESMO Motor que a Gênesis usa.
  assert.equal(by('CORE | Serviços | Preparar dispatch').parameters.jsCode, read('n8n/sources/noria_turn_dispatch.js').replace(/\r\n/g, '\n').trimEnd());
  for (const [name, phase] of [['Preparar resposta', 'prepare'], ['Verificar disponibilidade', 'availability'], ['Finalizar resposta', 'finalize']]) {
    const call = by('CORE | Serviços | ' + name);
    assert.equal(call.type, 'n8n-nodes-base.executeWorkflow', name);
    assert.equal(call.parameters.workflowId.value, 'mlKNPv862H2g3Gap', name);
    assert.equal(call.parameters.options.waitForSubWorkflow, true, name);
    assert.equal(call.parameters.jsCode, undefined, 'nenhum motor embutido no pai');
    const marker = by('CORE | Serviços | ' + name + ' | Fase');
    assert.equal(marker.type, 'n8n-nodes-base.code', name);
    assert.ok(marker.parameters.jsCode.includes("noria_engine_phase: '" + phase + "', noria_engine_contract: 'noria_engine_phase_v1'"), name);
  }
  // As três chamadas à EXT v2 apontam para o mesmo workflow, nunca para a EXT v1 nem para a Gênesis.
  const extIds = new Set(['bootstrap', 'decisão', 'reavaliação'].map(step => {
    const call = by('CORE | Serviços | Executar EXT ' + step);
    assert.equal(call.type, 'n8n-nodes-base.executeWorkflow');
    assert.equal(call.parameters.options.waitForSubWorkflow, true);
    return call.parameters.workflowId.value;
  }));
  assert.equal(extIds.size, 1);
  assert.ok(![by('CORE | Executar EXT Núbia').parameters.workflowId.value, by('CORE | Executar EXT Gênesis').parameters.workflowId.value].includes([...extIds][0]));

  // Rotas legadas intactas.
  const has = (from, to, branch) => (core.connections[from]?.main?.[branch] || []).some(c => c.node === to);
  assert.ok(has('CORE - É Núbia?', 'CORE | Executar EXT Núbia', 0));
  assert.ok(has('CORE | Executar EXT Núbia', 'CORE | Motor conversacional único | Fase', 0));
  assert.ok(has('CORE | Preparar dispatch Genesis', 'CORE | Turno terminal Genesis?', 0));
  assert.ok(has('CORE | Executar EXT Genesis por turno', 'CORE | Preparar resposta | Fase', 0));
  assert.ok(has('CORE | Executar EXT Genesis comercial', 'CORE | Finalizar resposta | Fase', 0));
  assert.ok(has('Recuperar Fila WhatsApp', 'Ler Fila WhatsApp', 0));
  assert.deepEqual(core.nodes.find(n => n.name === 'Recuperar Fila WhatsApp').parameters.rule.interval[0], { field: 'seconds', secondsInterval: 30 });
  const diff = execFileSync('git', ['diff', '--stat', '--', 'n8n/workflows/NORIA-EXT-Nubia-NB-Bronze-Politica-de-Atendimento--vCDXJLqIBCZJRTVv.json'], { cwd: root }).toString().trim();
  assert.equal(diff, '', 'EXT Núbia v1 não foi alterada');
  const manifest = JSON.parse(readBuild('n8n/build_manifest.json'));
  const sha = text => require('node:crypto').createHash('sha256').update(text).digest('hex');
  assert.equal(manifest.router_sha256, sha(projected('n8n/sources/noria_router.js', ['tenant_identity', 'whatsapp_jid'])));
  const ext = JSON.parse(readBuild('n8n/workflows/NORIA-EXT-Nubia-NB-Bronze-Catalogo-de-Servicos--6jSiEH2ugboYSack.json'));
  assert.equal(ext.nodes.find(n => n.name === 'EXT | Serviços Núbia v2').parameters.jsCode.replace(/\r\n/g, '\n'), projected('n8n/sources/nubia_extension.js', ['tenant_identity', 'text_variants']));
});

test('auditoria semântica: cada afirmação precisa de uma autoridade existente e do tipo permitido; sem cobertura ou sem fonte, rejeita', () => {
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], {
    SERVICES_ASSERTION_CATEGORIES: ['price', 'service', 'schedule', 'availability', 'reservation', 'payment', 'handoff', 'preparation', 'conditions', 'health_safety', 'result_promise', 'conversational'],
    SERVICES_SUPPORT_KINDS: ['fact', 'block', 'availability', 'reservation_receipt', 'payment_forward', 'handoff_execution', 'customer_provided', 'none'],
    SERVICES_SUPPORT_RULES: (() => { const kinds = ['fact', 'block', 'availability', 'reservation_receipt', 'payment_forward', 'handoff_execution', 'customer_provided', 'none'];
      return { price: ['fact', 'block'], service: ['fact', 'block', 'customer_provided'], schedule: ['fact', 'block', 'availability'], availability: ['availability'], reservation: ['reservation_receipt'],
        payment: ['payment_forward', 'fact', 'block'], handoff: ['handoff_execution'], preparation: ['block', 'fact'], conditions: ['fact', 'block'], health_safety: ['fact', 'block'], result_promise: ['fact', 'block'], conversational: kinds }; })(),
  }).servicesVerifySemanticReport;
  const base = { decision: { facts: [{ fact_id: 'f1', value: '10.00' }], approved_blocks: [{ key: 'b1' }] }, execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } },
    proof: { available_starts: ['10:00'] }, semantic: { slots: { customer_name: 'Maria' } }, blocks: [{ key: 'b1', text: 'O preparo exige pele limpa e sem hidratante. Custa R$ 10,00.' }] };
  const report = (assertions, covers = true) => verify({ assertions, covers_entire_reply: covers }, base);
  const item = (category, support, reference = '', quote = '', text = 't') => ({ text, category, support, reference, quote });
  const opening = [item('conversational', 'none', '', '', 'Oie, maravilhosa! Como posso ajudar?')];
  assert.ok(verify({ assertions: opening, covers_entire_reply: true, opening_repeated: true }, { ...base, hasRecentBusiness: true }).failures.includes('AUDIT_REPEATED_OPENING'));
  assert.equal(verify({ assertions: opening, covers_entire_reply: true, opening_repeated: false }, { ...base, hasRecentBusiness: true }).status, 'approved');
  assert.equal(report([item('price', 'fact', 'f1', '10.00'), item('conversational', 'none'), item('availability', 'availability', '10:00'), item('service', 'customer_provided', 'customer_name')]).status, 'approved');
  // existence is not support: the quote must be literal and the asserted figures must be the authority's
  // IA-01: citar o fato literalmente não sustenta uma afirmação que não trata dele
  const premium = { ...base, decision: { facts: [{ fact_id: 'f2', value: 'sala individual e máquina dupla' }], approved_blocks: [] } };
  const premiumReport = text => verify({ assertions: [item('service', 'fact', 'f2', 'sala individual e máquina dupla', text)], covers_entire_reply: true }, premium);
  assert.ok(premiumReport('O Premium difere do Clássico por produtos e cuidados extras no atendimento').failures.includes('AUDIT_ASSERTION_NOT_GROUNDED:service'), 'afirmação sem relação com o fato citado');
  assert.equal(premiumReport('No Premium você tem sala individual e máquina dupla para o bronze').status, 'approved', 'afirmação fiel ao fato');
  // IA-02: lote com saudação + pedido; a auditoria precisa confirmar que o pedido foi tratado
  const covered = (flag) => verify({ assertions: opening, covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: flag }, { ...base, requireRequestCoverage: true });
  assert.ok(covered(false).failures.includes('AUDIT_REQUEST_NOT_COVERED'), 'só a saudação foi respondida');
  assert.ok(covered(undefined).failures.includes('AUDIT_REQUEST_NOT_COVERED'), 'relatório sem a confirmação de cobertura');
  assert.equal(covered(true).status, 'approved');
  assert.ok(report([item('price', 'fact', 'f1', '99.00')]).failures.includes('AUDIT_QUOTE_MISMATCH:fact'), 'fato existe mas o valor citado não é o dele');
  assert.ok(report([item('preparation', 'block', 'b1', 'basta chegar de biquíni')]).failures.includes('AUDIT_QUOTE_MISMATCH:block'), 'trecho que não está no bloco');
  assert.ok(report([item('preparation', 'block', 'b1', 'pele limpa e sem hidratante')]).status === 'approved', 'trecho literal do bloco');
  assert.ok(report([item('price', 'fact', 'f1', '10.00', 'custa R$ 12,00')]).failures.includes('AUDIT_ASSERTED_AMOUNT_NOT_IN_AUTHORITY'), 'valor da afirmação fora da autoridade');
  assert.ok(report([item('availability', 'availability', '10:00', '', 'tem às 16:00')]).failures.includes('AUDIT_ASSERTED_TIME_NOT_IN_AUTHORITY'), 'horário da afirmação fora da prova');
  assert.ok(report([item('health_safety', 'none')]).failures.includes('AUDIT_UNSUPPORTED_ASSERTION:health_safety'), 'segurança sem fonte');
  assert.ok(report([item('result_promise', 'customer_provided', 'customer_name')]).failures.includes('AUDIT_UNSUPPORTED_ASSERTION:result_promise'), 'o cliente não sustenta promessa');
  assert.ok(report([item('price', 'fact', 'f9')]).failures.includes('AUDIT_SUPPORT_NOT_FOUND:price:fact'), 'fato inexistente');
  assert.ok(report([item('availability', 'availability', '16:00')]).failures.includes('AUDIT_SUPPORT_NOT_FOUND:availability:availability'), 'horário fora da prova');
  assert.ok(report([item('reservation', 'reservation_receipt')]).failures.includes('AUDIT_SUPPORT_NOT_FOUND:reservation:reservation_receipt'), 'reserva sem recibo');
  assert.ok(report([item('handoff', 'handoff_execution')]).failures.includes('AUDIT_SUPPORT_NOT_FOUND:handoff:handoff_execution'), 'handoff sem execução');
  assert.ok(report([item('preparation', 'block', 'b9')]).failures.includes('AUDIT_SUPPORT_NOT_FOUND:preparation:block'), 'preparo sem bloco autorizado');
  assert.ok(report([item('conversational', 'none')], false).failures.includes('AUDIT_COVERAGE_NOT_CONFIRMED'));
  assert.deepEqual(verify({ assertions: 'x' }, base).failures, ['AUDIT_REPORT_INVALID']);
});

// ------------------------------------------------------------------ roteador por configuração
const routerCode = read('n8n/sources/noria_router.js');
const NUBIA = { tenant_slug: 'clinica_nubia_oficial', tenant_id: TENANT, instance: 'inst', remoteJid: '5524999990001@s.whatsapp.net' };
const validDeclaration = { enabled: true, contract: 'noria_turn_pipeline_v1', capability: 'services_v1', contract_version: '2.0', rollout: 'pilot', pilot: { allowed_contacts: ['+55 (24) 99999-0001'] } };
async function route({ input = NUBIA, declared, claimed = [], pins = [], failSettings = false, settingsExtra = {} } = {}) {
  const calls = [];
  const httpRequest = async ({ url }) => {
    const endpoint = url.split('/rest/v1/')[1]; calls.push(endpoint);
    if (failSettings && endpoint.startsWith('tenant_settings')) throw new Error('db');
    // O roteador confirma a identidade no banco: slug do tenant ativo e instância de canal WhatsApp ativo do mesmo tenant.
    if (endpoint.startsWith('tenants?')) return [{ id: input.tenant_id, slug: input.tenant_slug, status: 'active' }];
    if (endpoint.startsWith('channels?')) return [{ external_id: input.instance, config: {}, status: 'active' }];
    if (endpoint.startsWith('tenant_settings')) return [{ settings: { ...settingsExtra, ...(declared === undefined ? {} : { noria_turn_pipeline: declared }) } }];
    if (endpoint.startsWith('conversation_turn_queue')) return claimed.length ? [{ claimed }] : [];
    // pins are scoped by tenant: a marker of another tenant is invisible
    if (endpoint.startsWith('channel_events')) return endpoint.includes('tenant_id=eq.' + TENANT) ? pins.filter(pin => endpoint.includes(encodeURIComponent(pin))).map(pin => ({ external_message_id: pin })) : [];
    throw new Error('unexpected ' + endpoint);
  };
  const out = await new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', routerCode).call({ helpers: { httpRequest } }, input, { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'k' }, {}, () => ({}));
  return { json: out.json, calls };
}
const version = r => r.json.noria_pipeline === 'services_v1' ? '2.0' : r.json.noria_contract_version;

test('roteador: Gênesis e demais caminhos legados idênticos; Núbia só vai ao 2.0 por declaração válida, habilitada e no escopo', async () => {
  const genesis = await route({ input: { ...NUBIA, tenant_slug: 'wesley_automoveis' }, declared: validDeclaration });
  assert.equal(genesis.json.noria_contract_version, '2.0');
  assert.equal(genesis.json.noria_extension, 'genesis');
  assert.equal(genesis.json.noria_pipeline, undefined);
  assert.deepEqual(genesis.calls, [], 'a Gênesis não lê configuração do pipeline');
  const dynamic = await route({ input: { ...NUBIA, tenant_slug: 'novo_tenant' }, settingsExtra: { noria_client_policy: { profile: 'p' } }, declared: validDeclaration });
  assert.equal(dynamic.json.noria_extension, 'saas_dynamic');
  assert.equal(dynamic.json.noria_pipeline, undefined, 'tenant SaaS dinâmico não participa do pipeline de serviços');
  for (const [label, declared] of [['sem declaração', undefined], ['desabilitada', { ...validDeclaration, enabled: false }]]) {
    const r = await route({ declared });
    assert.equal(version(r), '1.0', label);
    assert.equal(r.json.noria_extension, 'nubia', label);
    assert.equal(r.json.noria_router, 'core_3wf_v1', label);
    assert.equal(r.json.noria_dispatch_phase, 'bootstrap', label);
  }
  const pilot = await route({ declared: validDeclaration });
  assert.equal(version(pilot), '2.0');
  assert.equal(pilot.json.noria_router, 'services_v2');
  assert.equal(pilot.json.noria_dispatch_phase, 'bootstrap');
  assert.equal(version(await route({ input: { ...NUBIA, remoteJid: '5524988880002@s.whatsapp.net' }, declared: validDeclaration })), '1.0', 'contato fora do piloto segue no 1.0');
  assert.equal(version(await route({ declared: { ...validDeclaration, rollout: 'all', pilot: undefined }, input: { ...NUBIA, remoteJid: '5524988880002@s.whatsapp.net' } })), '2.0', 'rollout explícito para todos');
  assert.ok(pilot.calls.every(c => c.includes('tenant_id=eq.' + TENANT)), 'toda leitura é filtrada pelo tenant');
});

test('roteador: declaração habilitada e inválida ou configuração indisponível falham fechado, sem fallback entre versões', async () => {
  for (const declared of [{ ...validDeclaration, rollout: undefined }, { ...validDeclaration, rollout: 'pilot', pilot: { allowed_contacts: [] } }, { ...validDeclaration, capability: 'outra' },
    { ...validDeclaration, contract_version: '3.0' }, { ...validDeclaration, contract: 'x' }, 'ligado']) {
    await assert.rejects(route({ declared }), /NORIA_ROTEAMENTO_PIPELINE_CONFIG_INVALIDA/);
  }
  await assert.rejects(route({ declared: validDeclaration, failSettings: true }), /NORIA_ROTEAMENTO_PIPELINE_INDISPONIVEL/);
});

test('roteador: pino prevalece; sem pino vale a declaração vigente', async () => {
  const claimed = [{ id: 'ext-1', event_id: 'ev-1' }, { id: 'ext-2', event_id: 'ev-2' }];
  const inFlightV2 = await route({ declared: { ...validDeclaration, enabled: false }, claimed, pins: ['noria_pin_2.0_ev-2'] });
  assert.equal(version(inFlightV2), '2.0', 'lote fixado no 2.0 continua no 2.0 mesmo após a reversão');
  assert.equal(inFlightV2.json.noria_router, 'services_v2_pinned');
  const unpinnedClaim = await route({ declared: validDeclaration, claimed });
  assert.equal(version(unpinnedClaim), '2.0', 'sem pino, a declaração vigente decide a rota');
  const otherTenantPin = await route({ declared: validDeclaration, claimed, pins: ['noria_pin_2.0_ev-2'], input: { ...NUBIA, tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } });
  assert.equal(otherTenantPin.json.noria_router, 'services_v2', 'marcador de outro tenant não vale; aplica-se a declaração');
});

test('guardas do CORE: o legado recusa lote fixado no pipeline; turno despachado nunca cai no legado', async () => {
  const guard = loadCore(['servicesPinFound'], { turn: { messages: [{ event_id: 'ev-1' }, { event_id: 'ev-2' }] }, chatId: 'jid', encodeFilter: encodeURIComponent,
    supabaseGet: async url => (url.includes('noria_pin_2.0_ev-2') && url.includes('tenant_id=eq.t1') ? [{ id: 'x' }] : []) });
  assert.equal(await guard.servicesPinFound({ tenant: { id: 't1' } }, '2.0'), true);
  assert.equal(await guard.servicesPinFound({ tenant: { id: 't2' } }, '2.0'), false, 'isolado por tenant');
  assert.match(coreCode, /provenance === 'noria_turn_dispatch_v1'\) throw new Error\('NORIA_TURN_PIPELINE_DISABLED_FOR_PINNED_TURN'\)/);
  assert.match(coreCode, /throw new Error\('NORIA_TURN_PINNED_TO_OTHER_PIPELINE'\)/);
});

// ------------------------------------------------------------------ publicação
test('publicação: a comparação com o n8n ignora a ordem das chaves e ainda acusa diferença real', () => {
  // O n8n devolve os mesmos campos em outra ordem; isso não pode bloquear a publicação nem esconder mudança de verdade.
  const { diffWorkflows } = require(path.join(root, 'scripts/publish_nubia_v2.cjs'));
  const repo = { nodes: [{ name: 'A', type: 't', typeVersion: 1, parameters: { b: 1, a: { y: 2, x: 1 } } }], connections: { A: { main: [[{ node: 'B', type: 'main', index: 0 }]] } } };
  const reordered = { nodes: [{ parameters: { a: { x: 1, y: 2 }, b: 1 }, typeVersion: 1, type: 't', name: 'A' }], connections: { A: { main: [[{ index: 0, type: 'main', node: 'B' }]] } } };
  assert.deepEqual(diffWorkflows(reordered, repo).unexpected, []);
  const changed = { nodes: [{ name: 'A', type: 't', typeVersion: 1, parameters: { b: 2, a: { y: 2, x: 1 } } }], connections: repo.connections };
  assert.deepEqual(diffWorkflows(changed, repo).unexpected, ['node_parameters_differ:A']);
  const rewired = { nodes: repo.nodes, connections: { A: { main: [[{ node: 'C', type: 'main', index: 0 }]] } } };
  assert.deepEqual(diffWorkflows(rewired, repo).unexpected, ['connection_differs:A']);
});

test('publicação: nova arquitetura é recusada para revisão', () => {
  const { buildArtifact } = require(path.join(root, 'scripts/publish_nubia_v2.cjs'));
  const core = JSON.parse(readBuild('n8n/workflows/NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json'));
  assert.throws(() => buildArtifact(core, 'EXT-V2-REAL-ID'), /NORIA_PARENT_ARCHITECTURE_REVIEW_REQUIRED/);
});

test('piloto: só um JID de telefone do ingresso autenticado casa; LID, grupo e configuração com número inválido não', async () => {
  for (const jid of ['5524999990001@lid', '5524999990001@g.us', '5524999990001', '5524999990001@s.whatsapp.net.evil', '1203630000@g.us']) {
    assert.equal(version(await route({ declared: validDeclaration, input: { ...NUBIA, remoteJid: jid } })), '1.0', jid);
  }
  assert.equal(version(await route({ declared: validDeclaration, input: { ...NUBIA, remoteJid: '5524999990001:12@s.whatsapp.net' } })), '2.0', 'JID com sufixo de dispositivo do mesmo número');
  for (const bad of [['<NUMERO_INTERNO_AUTORIZADO_EM_DIGITOS>'], ['123'], ['55249999900011111111']]) {
    await assert.rejects(route({ declared: { ...validDeclaration, pilot: { allowed_contacts: bad } } }), /NORIA_ROTEAMENTO_PIPELINE_CONFIG_INVALIDA/);
  }
});

test('lote fixado: desligar a declaração não tira o turno em andamento do pipeline; só novos lotes mudam', () => {
  const pipelineFor = (declared, dispatched) => loadCore(['settingsFor', 'salesEnabled', 'turnPipelineFor'], {
    tenantBusinessRules: servicesPolicy, TURN_PIPELINE_CONTRACT: 'noria_turn_pipeline_v1', TURN_PIPELINE_CAPABILITIES: ['services_v1'],
    TURN_PIPELINE_FIELDS: ['contract', 'capability', 'contract_version', 'semantic_contract', 'decision_contract', 'decision_provenance'],
    inputJson: { noria_contract_version: '2.0', ...(dispatched ? { noria_business_context: { provenance: 'noria_turn_dispatch_v1' } } : {}) },
  }).turnPipelineFor({ settings: { settings: declared === undefined ? {} : { noria_turn_pipeline: declared } } });
  for (const off of [undefined, { ...declared, enabled: false }]) {
    assert.equal(pipelineFor(off, false), null, 'novo lote: legado');
    assert.equal(pipelineFor(off, true).capability, 'services_v1', 'lote já despachado: continua no pipeline');
  }
  assert.throws(() => pipelineFor({ ...declared, decision_provenance: 'outra' }, true), /NORIA_TURN_PIPELINE_CONFIG_INVALID/, 'declaração ligada e divergente continua falhando fechado');
});

// ------------------------------------------------------------ contrato de auditoria e composição (incidentes NB Bronze 2026-11-12)
// Carrega constantes REAIS do CORE (não cópias) para que o teste acompanhe o código.
function coreConsts(names) {
  const ast = ts.createSourceFile('core.js', coreCode, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const source = ast.statements.filter(ts.isVariableStatement)
    .filter(n => n.declarationList.declarations.some(d => names.includes(d.name.getText(ast)))).map(n => n.getText(ast)).join('\n');
  return new Function(source + '\nreturn {' + names.join(',') + '};')();
}
const AUDIT_CONSTS = coreConsts(['SERVICES_ASSERTION_CATEGORIES', 'SERVICES_SUPPORT_KINDS', 'SERVICES_SUPPORT_RULES']);

test('auditoria: reserva CONCLUÍDA exige recibo; encaminhamento é handoff; negar reserva é permitido; afirmar sem recibo continua reprovado', () => {
  const verify = loadCore(['servicesVerifySemanticReport'], AUDIT_CONSTS).servicesVerifySemanticReport;
  const exec = (over = {}) => ({ reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: true }, ...over });
  const base = (execution = exec()) => ({ decision: { facts: [], approved_blocks: [] }, execution, proof: null, semantic: { slots: {} }, blocks: [] });
  const item = (category, support, polarity = 'affirms', text = 'texto') => ({ text, category, support, reference: '', quote: '', polarity });
  const run = (assertions, execution) => verify({ assertions, covers_entire_reply: true }, base(execution));
  // "vou encaminhar seu pedido à equipe" = handoff executado
  assert.equal(run([item('handoff', 'handoff_execution')]).status, 'approved');
  assert.ok(run([item('handoff', 'handoff_execution')], exec({ handoff: { executed: false } })).failures.includes('AUDIT_SUPPORT_NOT_FOUND:handoff:handoff_execution'));
  // afirmar reserva sem recibo (com ou sem handoff) segue reprovado
  assert.ok(run([item('reservation', 'handoff_execution')]).failures.includes('AUDIT_UNSUPPORTED_ASSERTION:reservation'));
  assert.ok(run([item('reservation', 'none')]).failures.includes('AUDIT_UNSUPPORTED_ASSERTION:reservation'));
  // negar a reserva ("ainda não foi feita") não induz a erro quando não há recibo
  assert.equal(run([item('reservation', 'none', 'denies', 'ainda não reservei nada')]).status, 'approved');
  // mas negar uma reserva que existe (recibo) é contradição
  const receipt = exec({ reservation: { status: 'created', appointment: { requested_date: '2031-03-15', requested_time: '10:00' } } });
  assert.ok(run([item('reservation', 'none', 'denies')], receipt).failures.includes('AUDIT_UNSUPPORTED_ASSERTION:reservation'));
  // com recibo, a afirmação de reserva concluída é sustentada
  assert.equal(verify({ assertions: [{ ...item('reservation', 'reservation_receipt'), reference: '10:00' }], covers_entire_reply: true }, base(receipt)).status, 'approved');
});

// Caso real NB Bronze (27/11): "Quando posso agendar meu bronze ??" foi encaminhado, mas o auditor rotulou "nossa equipe vai
// verificar os horários" com support fact (schedulable_by) em vez de handoff_execution, e a resposta foi reprovada.
test('auditoria: promessa de atendimento da equipe vale quando o handoff foi executado, mesmo com rótulo de suporte errado', () => {
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], AUDIT_CONSTS).servicesVerifySemanticReport;
  const base = executed => ({ decision: { facts: [{ fact_id: 'service.jato.schedulable_by', value: 'human' }, { fact_id: 'service.jato.price', value: '149.99' }], approved_blocks: [] },
    execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed } }, proof: null, semantic: { slots: {} }, blocks: [] });
  const promise = { text: 'Para agendamento do Bronze a Jato, nossa equipe vai te atender para verificar os horários e confirmar tudo', category: 'handoff',
    support: 'fact', reference: 'service.jato.schedulable_by', quote: 'human', polarity: 'affirms' };
  const run = (items, executed) => verify({ assertions: items, covers_entire_reply: true }, base(executed));
  assert.equal(run([promise], true).status, 'approved');
  assert.equal(run([{ ...promise, support: 'none', reference: '', quote: '' }], true).status, 'approved');
  // Sem handoff executado a promessa continua falsa e reprovada.
  assert.ok(run([promise], false).failures.includes('AUDIT_UNSUPPORTED_ASSERTION:handoff'));
  // Negar o encaminhamento quando ele aconteceu não é promovido.
  assert.ok(run([{ ...promise, polarity: 'denies' }], true).failures.includes('AUDIT_UNSUPPORTED_ASSERTION:handoff'));
  // Valor sem autoridade dentro da promessa continua reprovado.
  assert.ok(run([{ ...promise, text: 'nossa equipe confirma o valor de R$ 200,00 com você' }], true).failures.includes('AUDIT_ASSERTED_AMOUNT_NOT_IN_AUTHORITY'));
  // Fora do expediente: o horário de retorno citado no fato referenciado continua sustentado depois da promoção.
  const hours = { decision: { facts: [{ fact_id: 'business_hours.summary', value: 'segunda a sábado, das 08:00 às 18:00' }], approved_blocks: [] },
    execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: true } }, proof: null, semantic: { slots: {} }, blocks: [] };
  const back = { text: 'a equipe continua seu atendimento amanhã a partir das 08:00', category: 'handoff', support: 'fact', reference: 'business_hours.summary', quote: 'das 08:00 às 18:00', polarity: 'affirms' };
  assert.equal(verify({ assertions: [back], covers_entire_reply: true }, hours).status, 'approved');
  assert.ok(verify({ assertions: [{ ...back, text: 'a equipe te chama amanhã às 07:00' }], covers_entire_reply: true }, hours).failures.includes('AUDIT_ASSERTED_TIME_NOT_IN_AUTHORITY'));
  // Rótulo de agenda, reserva, pagamento ou dado da cliente indica conteúdo de outra natureza: não é promovido.
  for (const support of ['availability', 'reservation_receipt', 'payment_forward', 'customer_provided', 'attached_block']) {
    assert.ok(run([{ ...promise, text: 'a equipe confirma sua vaga às 10:00', support, reference: '10:00' }], true).failures.includes('AUDIT_UNSUPPORTED_ASSERTION:handoff'), support);
  }
});

test('auditoria: instrução separa reserva concluída (recibo) de encaminhamento (handoff)', async () => {
  let rules = [];
  const { servicesSemanticAudit } = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport'], { ...AUDIT_CONSTS,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, _p, _s, instructions) => { rules = instructions; return { value: { assertions: [], covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true }, model: 'm' }; } });
  await servicesSemanticAudit({}, { reply: 'r', decision: { facts: [], approved_blocks: [] }, execution: { handoff: { executed: true } }, proof: null, semantic: {}, blocks: [] });
  const line = rules.find(text => text.startsWith('reservation é SOMENTE'));
  assert.ok(line, 'instrução da fronteira reservation × handoff presente');
  assert.ok(line.includes('reservation_receipt') && line.includes('handoff_execution') && line.includes('polarity denies'));
});

// Regressão de 04/12 (Núbia, reproduzida com o Gemini real): para "Tem bronze pra grávida?" sem fonte autorizada, o compositor seguiu a
// própria instrução ("diga que não tem essa informação confirmada") e o auditor classificou essa frase como service sem suporte,
// mandando toda pergunta de saúde sem fonte para a contingência. Declarar falta de informação não é afirmação sobre o serviço.
test('auditoria: declarar que não tem a informação confirmada é conversational; negar algo do serviço continua exigindo autoridade', async () => {
  let rules = [];
  const { servicesSemanticAudit } = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport'], { ...AUDIT_CONSTS,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, _p, _s, instructions) => { rules = instructions; return { value: { assertions: [], covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true }, model: 'm' }; } });
  await servicesSemanticAudit({}, { reply: 'r', decision: { facts: [], approved_blocks: [] }, execution: { handoff: { executed: true } }, proof: null, semantic: {}, blocks: [] });
  const line = rules.find(text => /não tem essa informação confirmada/.test(text));
  assert.ok(line, 'instrução sobre declarar falta de informação presente');
  assert.ok(/conversational/.test(line) && /support/.test(line), 'falta de informação é conversational');
  assert.ok(/não fazemos|não é indicado/.test(line), 'negar algo do serviço continua sendo afirmação que exige autoridade');

  // A verificação determinística não muda: service sem suporte continua reprovado.
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], AUDIT_CONSTS).servicesVerifySemanticReport;
  const base = { decision: { facts: [], approved_blocks: [] }, execution: { handoff: { executed: true } }, proof: null, semantic: { slots: {} }, blocks: [] };
  const report = assertions => ({ covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true, assertions });
  assert.equal(verify(report([{ text: 'Não tenho essa informação confirmada por aqui.', category: 'conversational', support: 'none', reference: '', quote: '', polarity: 'affirms' }]), base).status, 'approved');
  assert.notEqual(verify(report([{ text: 'Não fazemos bronze em gestantes.', category: 'service', support: 'none', reference: '', quote: '', polarity: 'denies' }]), base).status, 'approved');
});

test('auditoria: schedule aceita customer_provided para repetir dia/horário da cliente; horário diferente ou disponibilidade seguem exigindo prova', () => {
  const verify = loadCore(['servicesVerifySemanticReport'], AUDIT_CONSTS).servicesVerifySemanticReport;
  const base = { decision: { facts: [], approved_blocks: [] }, execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } },
    proof: null, semantic: { slots: { date: '2031-03-15', time: '09:30' } }, blocks: [] };
  const item = (category, support, reference, text) => ({ text, category, support, reference, quote: '', polarity: 'affirms' });
  const run = (assertions, over = {}) => verify({ assertions, covers_entire_reply: true }, { ...base, ...over });
  assert.equal(run([item('schedule', 'customer_provided', 'time', 'Você pediu amanhã às 9:30')]).status, 'approved');
  assert.equal(run([item('schedule', 'customer_provided', 'date', 'Você pediu o dia 15/03')]).status, 'approved');
  assert.ok(run([item('schedule', 'customer_provided', 'time', 'Pode ser às 10:00?')]).failures.includes('AUDIT_ASSERTED_TIME_NOT_IN_AUTHORITY'), 'horário que a cliente não pediu');
  assert.ok(run([item('schedule', 'customer_provided', 'time', 'às 9:30')], { semantic: { slots: {} } }).failures.includes('AUDIT_SUPPORT_NOT_FOUND:schedule:customer_provided'), 'a cliente não informou horário');
  assert.ok(run([item('availability', 'customer_provided', 'time', 'Tenho 9:30 livre')]).failures.includes('AUDIT_UNSUPPORTED_ASSERTION:availability'), 'horário como disponível exige prova');
});

test('esquema semântico não exige session_id do modelo', () => {
  const { servicesSemanticSchema } = loadCore(['servicesSemanticSchema'], {});
  const schema = servicesSemanticSchema(offered, ['s1']);
  assert.equal(schema.properties.services.items.properties.session_id, undefined);
  assert.ok(!schema.properties.services.items.required.includes('session_id'));
  assert.equal(schema.properties.slots.properties.session_id, undefined);
  assert.ok(!schema.properties.slots.required.includes('session_id'));
});

// Caso real (04/12, Núbia): "Teria duas vagas pra hoje? Bronze premium" virava pedido de uma pessoa. O contrato passa a descrever,
// com evidência, que o pedido é para mais de uma pessoa; quem decide o que fazer é a EXT.
test('esquema semântico traz group_booking opcional com evidência e regra de interpretação', () => {
  const { servicesSemanticSchema } = loadCore(['servicesSemanticSchema'], {});
  const schema = servicesSemanticSchema(offered, ['s1']);
  assert.equal(schema.properties.group_booking?.properties?.declared?.type, 'BOOLEAN');
  assert.deepEqual(schema.properties.group_booking.required, ['declared', 'evidence_ids']);
  assert.ok(!schema.required.includes('group_booking'));
  const { SERVICES_SEMANTIC_RULES } = coreConsts(['SERVICES_SEMANTIC_RULES']);
  const line = SERVICES_SEMANTIC_RULES.find(text => /group_booking/.test(text));
  assert.ok(line, 'regra de interpretação do group_booking ausente');
  assert.match(line, /mais de uma pessoa/);
  assert.match(line, /outra pessoa/);
});

// Caso real (04/12, 21:55 UTC): "a agenda de dezembro pro Natal já está aberta?" virou booking_rules; sem pedido de
// disponibilidade a EXT não apontava os dados faltantes e a IA afirmou "a agenda já está aberta" sem fonte.
test('interpretação trata pergunta sobre agenda aberta ou vagas em um período como pedido de disponibilidade', () => {
  const { SERVICES_SEMANTIC_RULES } = coreConsts(['SERVICES_SEMANTIC_RULES']);
  const regra = SERVICES_SEMANTIC_RULES.find(text => /agenda/.test(text) && /availability_request/.test(text) && /periodo/.test(text));
  assert.ok(regra, 'falta a regra de agenda aberta ou vagas em um período');
  assert.match(regra, /mesmo sem servico ou dia exato/);
  assert.match(regra, /booking_rules/);
});

// No simulador (04/12), com a regra de grupo como fato e sem passagem decidida, a IA ainda escreveu "vou chamar a equipe" por
// conta própria e o turno caiu na contingência. Com GROUP_BOOKING_REQUESTED sem passagem, o compositor segue uma pessoa por vez.
test('servicesComposeReply conduz pedido de grupo uma pessoa por vez quando não há passagem executada', async () => {
  let composeRules = [];
  const core = loadCore(['servicesComposeReply', 'servicesPreparationBlockKeys', 'servicesHasRecentBusiness', 'conversationForModel'], {
    ...COMPOSE_CONSTS, inputJson: { semantic_intent: {} }, turn: { messages: [] }, buildDateContext: () => ({}), audioHistoryText: row => row.message_text,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }), SERVICES_CLAIM_KINDS: ['fact', 'slot', 'reservation', 'payment', 'handoff', 'preparation'],
    SERVICES_PREPARATION_PURPOSES: ['preparation', 'what_to_bring', 'general_info'],
    servicesGeminiJson: async (_c, _n, _p, _s, rules) => { composeRules = rules; return { value: { reply: 'ok', block_keys: [], claims: [] }, model: 'm' }; },
  });
  await core.servicesComposeReply({}, { services: [], facts: [], actions: {}, reason_codes: ['GROUP_BOOKING_REQUESTED'], approved_blocks: [] }, { reservation: {} }, [], null, []);
  const line = composeRules.find(text => /GROUP_BOOKING_REQUESTED/.test(text));
  assert.ok(line, 'falta instrução para pedido de mais de uma pessoa');
  assert.match(line, /uma pessoa por vez/);
  assert.match(line, /handoff\.executed/);
  // Com a equipe assumindo, a IA não afirma regra de grupo (sem política configurada, não há autoridade para isso).
  assert.match(line, /executed=true, diga apenas que a equipe vai organizar o agendamento, sem afirmar regra/);
});

const COMPOSE_CONSTS = coreConsts(['SERVICES_CLAIM_KINDS', 'SERVICES_PREPARATION_PURPOSES', 'SERVICES_NO_BLOCK_KEY', 'SERVICES_CLAIM_STATUSES', 'SERVICES_NO_CLAIM_STATUS']);
async function composeCapture({ decision, history = [] }) {
  let captured = null;
  const names = ['servicesComposeReply', 'servicesPreparationBlockKeys', 'servicesHasRecentBusiness', 'conversationForModel'];
  const core = loadCore(names, { ...COMPOSE_CONSTS, inputJson: { semantic_intent: {} }, turn: { messages: [] }, buildDateContext: () => ({}), audioHistoryText: row => row.message_text,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, payload, schema, rules) => { captured = { payload, schema, rules }; return { value: {}, model: 'm', usage: {} }; } });
  await core.servicesComposeReply({}, decision, { reservation: { status: 'not_attempted' } }, [], null, history);
  return captured;
}
const outboundRow = { direction: 'outbound', message_text: 'Oi!', ai_provider: 'services_pipeline' };

// Regressão de 04/12 (Núbia, reproduzida com o Gemini real): com status em texto livre, o compositor devolveu
// { kind: 'handoff', value: 'announced', status: 'executed' }, copiando execution.handoff.executed, e a auditoria barrou a resposta
// (AUDIT_CLAIM_STATUS_INVALID), levando à contingência. O esquema precisa limitar status ao que a auditoria aceita.
test('compositor: status das claims é enum com os valores que a auditoria aceita, e cada um passa no seu tipo', async () => {
  const { schema, rules } = await composeCapture({ decision: { services: [], facts: [], actions: {}, approved_blocks: [] } });
  const statusEnum = schema.properties.claims.items.properties.status.enum;
  assert.ok(Array.isArray(statusEnum), 'status precisa ser enum');
  assert.ok(!statusEnum.includes('executed') && !statusEnum.includes('') && !statusEnum.includes('confirmed'));
  assert.ok(statusEnum.includes('none'));
  assert.ok(rules.some(line => /status/.test(line) && /announced/.test(line) && /none/.test(line)));

  const audit = loadCore(['servicesAudit'], { ...COMPOSE_CONSTS }).servicesAudit;
  const receipt = { status: 'created', appointment: { requested_date: '2031-03-15', requested_time: '10:00' } };
  const byStatus = {
    completed: { claim: { kind: 'reservation', date: '2031-03-15', time: '10:00' }, execution: { reservation: receipt } },
    not_completed: { claim: { kind: 'reservation' }, execution: {} },
    awaiting_verification: { claim: { kind: 'payment' }, execution: { payment_forward: { updated: true } } },
    not_declared: { claim: { kind: 'payment' }, execution: {} },
    announced: { claim: { kind: 'handoff' }, execution: { handoff: { executed: true } } },
    none: { claim: { kind: 'fact', fact_id: 'f1', value: '10.00' }, execution: {} },
  };
  assert.deepEqual([...statusEnum].sort(), Object.keys(byStatus).sort());
  const decision = { facts: [{ fact_id: 'f1', value: '10.00' }], approved_blocks: [], services: [] };
  for (const [status, { claim, execution }] of Object.entries(byStatus)) {
    const full = { fact_id: '', value: '', date: '', time: '', block_key: '-', ...claim, status };
    const result = audit({ composition: { reply: 'ok', block_keys: [], claims: [full] }, decision,
      execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false }, ...execution },
      proof: null, semantic: { slots: {} }, blocks: [] });
    assert.ok(!result.failures.includes('AUDIT_CLAIM_STATUS_INVALID'), status + ': ' + result.failures.join(','));
  }
});

test('compositor usa execução de handoff sem interpretar código comercial específico', async () => {
  const { rules } = await composeCapture({ decision: { services: [], facts: [], actions: {}, approved_blocks: [] } });
  assert.ok(!rules.some(line => line.includes('PREVIOUS_SERVICE_CUSTOMER')));
  assert.ok(rules.some(line => /handoff\.executed/.test(line) && /encaminh/i.test(line)));
});

test('fora do expediente: retorno da equipe depende de handoff executado', async () => {
  const { rules } = await composeCapture({ decision: { services: [], facts: [], actions: {}, approved_blocks: [] } });
  const rule = rules.find(line => line.includes('business_hours.configured'));
  assert.match(rule, /execution\.handoff\.executed/);
  assert.match(rule, /nao prometa.*contato/i);
});

test('auditoria recebe contexto operacional sem elevá-lo a autoridade factual', async () => {
  let payload, rules, schema;
  const { servicesSemanticAudit } = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport'], { ...AUDIT_CONSTS,
    tenantBusinessHoursStatus: () => ({ configured: true, is_open: false }),
    servicesGeminiJson: async (_c, _n, p, s, r) => { payload = p; schema = s; rules = r; return { value: { assertions: [{ text: 'Qual serviço?', category: 'conversational', support: 'none', reference: '', quote: '', polarity: 'affirms' }], covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true, uncovered_request: '' }, model: 'm' }; } });
  const decision = { status: 'ok', reason_codes: ['CLARIFICATION_REQUIRED'], facts: [], approved_blocks: [], actions: { handoff: { required: true } } };
  for (const messages of [['Olá', 'Boa tarde', 'Qual valor do bronze?'], ['valor sessão avulsa e pacotes'], ['Posso ter mais informações sobre isso?', 'Vcs são de angra?'], ['Posso ter mais informações sobre isso?']]) {
    await servicesSemanticAudit({}, { reply: 'Qual serviço?', decision, execution: { handoff: { executed: true } }, proof: null, semantic: {}, blocks: [], customerMessages: messages });
    assert.deepEqual(payload.customer_messages, messages);
    assert.deepEqual(payload.decision_context, { reason_codes: ['CLARIFICATION_REQUIRED'], handoff_required: true, handoff_executed: true, availability_missing: [], business_hours: { configured: true, is_open: false } });
  }
  assert.ok(!('decision_context' in payload.authorities));
  assert.ok(rules.some(line => /contexto.*não.*autoridade/i.test(line)));
  assert.ok(rules.some(line => /esclarecimento.*encaminhamento.*tratar.*pedidos independentes/i.test(line)));
  assert.ok(schema.properties.uncovered_request);
});

test('recomposição recebe candidata, falhas e pedido descoberto', async () => {
  const flow = composedFlow({ compositions: [reply('Olá!'), reply('Qual serviço?')], semanticReports: [
    { status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED'], assertions: 1, uncovered_request: 'Qual valor do bronze?' }, okReport] });
  await flow.run();
  assert.equal(flow.calls.compose.length, 2);
  assert.equal(flow.calls.compose[1].rejected_reply, 'Olá!');
  assert.deepEqual(flow.calls.compose[1].failures, ['AUDIT_REQUEST_NOT_COVERED']);
  assert.equal(flow.calls.compose[1].uncovered_request, 'Qual valor do bronze?');
});

test('compositor: block_key de claims restrito aos blocos de preparo autorizados para os serviços; sem bloco, sem claim de preparo', async () => {
  const decision = { services: [{ service_id: 's1' }], facts: [], actions: {}, approved_blocks: [
    { key: 'prep', purpose: 'preparation', applies_to_service_ids: ['s1'] }, { key: 'other', purpose: 'preparation', applies_to_service_ids: ['s9'] },
    { key: 'intro', purpose: 'presentation', applies_to_service_ids: ['s1'] }, { key: 'bring', purpose: 'what_to_bring', applies_to_service_ids: ['s1'] }] };
  const { schema } = await composeCapture({ decision });
  const claim = schema.properties.claims.items.properties;
  assert.deepEqual(claim.block_key.enum, ['prep', 'bring', COMPOSE_CONSTS.SERVICES_NO_BLOCK_KEY]);
  assert.ok(claim.kind.enum.includes('preparation'));
  const none = (await composeCapture({ decision: { ...decision, approved_blocks: [decision.approved_blocks[1], decision.approved_blocks[2]] } })).schema.properties.claims.items.properties;
  assert.deepEqual(none.block_key.enum, [COMPOSE_CONSTS.SERVICES_NO_BLOCK_KEY]);
  assert.ok(!none.kind.enum.includes('preparation'), 'sem bloco autorizado a claim de preparo não existe');
});

test('compositor: recebe opening como dado (true na primeira resposta da empresa, false depois)', async () => {
  const decision = { services: [], facts: [], actions: {}, approved_blocks: [] };
  assert.equal((await composeCapture({ decision, history: [{ direction: 'inbound', message_text: 'oi' }] })).payload.opening, true);
  assert.equal((await composeCapture({ decision, history: [{ direction: 'inbound', message_text: 'oi' }, outboundRow] })).payload.opening, false);
  assert.equal((await composeCapture({ decision, history: [{ direction: 'outbound', message_text: 'x', ai_provider: 'buffer' }] })).payload.opening, true, 'buffer não conta como resposta da empresa');
});

// NB Bronze 12–19/11: "qual o valor?" respondido com texto curto + bloco do menu de preços era reprovado por
// AUDIT_REQUEST_NOT_COVERED, porque o auditor de cobertura só via o texto e não o bloco anexado à mesma mensagem.
test('auditoria de cobertura: recebe os blocos anexados à mensagem e a instrução de considerá-los só para a cobertura', async () => {
  let payload = null; let rules = [];
  const { servicesSemanticAudit } = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport'], { ...AUDIT_CONSTS,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, p, _s, instructions) => { payload = p; rules = instructions;
      return { value: { assertions: [{ text: 'Temos várias opções', category: 'conversational', support: 'none', reference: '', quote: '', polarity: 'affirms' }],
        covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true }, model: 'm' }; } });
  const menu = { key: 'menu_precos', text: 'MENU • Bronze Clássico — R$ 99,99' };
  const result = await servicesSemanticAudit({}, { reply: 'Oie! Temos várias opções:', decision: { facts: [], approved_blocks: [{ key: 'menu_precos' }] },
    execution: { handoff: { executed: false } }, proof: null, semantic: {}, blocks: [menu], customerMessages: ['Qual o valor do bronze?'], attachedBlockKeys: ['menu_precos'] });
  assert.equal(result.status, 'approved');
  assert.deepEqual(payload.attached_blocks, [{ key: 'menu_precos', text: menu.text }], 'o auditor vê o que a cliente vai receber');
  const line = rules.find(text => text.startsWith('attached_blocks'));
  assert.ok(line && line.includes('addresses_customer_requests'), 'instrução: blocos anexados contam para a cobertura');
  assert.match(line, /não liste em assertions/i, 'instrução: afirmações dos blocos anexados não entram em assertions');
});

test('composição: o auditor semântico recebe as chaves dos blocos anexados pela composição atual', async () => {
  const seen = [];
  const core = loadCore(['servicesComposeAudited', 'servicesAudit', 'servicesHasRecentBusiness', 'conversationForModel', 'servicesPreparationBlockKeys', 'servicesAttachCopiedBlocks'], { ...COMPOSE_CONSTS,
    inputJson: { semantic_intent: { slots: {} } }, turn: { messages: [{ text: 'Qual o valor?' }] },
    servicesComposeReply: async () => ({ value: { reply: 'Temos várias opções:', block_keys: ['prep'], claims: [] }, model: 'm', usage: {} }),
    servicesSemanticAudit: async (_c, args) => { seen.push(args); return { status: 'approved', failures: [], assertions: 1 }; } });
  await core.servicesComposeAudited({}, { decision: { services: [{ service_id: 's1' }], facts: [], approved_blocks: [{ key: 'prep', purpose: 'preparation', applies_to_service_ids: ['s1'] }] },
    execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } },
    blocks: [{ key: 'prep', text: 'texto do bloco' }], proof: null, history: [] });
  assert.deepEqual(seen[0].attachedBlockKeys, ['prep']);
  assert.deepEqual(seen[0].customerMessages, ['Qual o valor?']);
});

// Núbia, 26/11 21:06 e 27/11 00:38 (Brasília): "No momento estamos fechados" classificado como availability e "Vou te enviar
// todos os detalhes" (aviso do bloco anexado) classificado como afirmação sobre o serviço mandaram a cliente para a equipe.
test('auditor: orientado sobre aberto/fechado agora e sobre o aviso de envio do bloco anexado', async () => {
  let rules = [];
  const { servicesSemanticAudit } = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport'], { ...AUDIT_CONSTS,
    tenantBusinessHoursStatus: () => ({ configured: true, is_open: false }),
    servicesGeminiJson: async (_c, _n, _p, _s, instructions) => { rules = instructions; return { value: { assertions: [], covers_entire_reply: true }, model: 'm' }; } });
  await servicesSemanticAudit({}, { reply: 'x', decision: { facts: [], approved_blocks: [] }, execution: { handoff: { executed: false } }, proof: null, semantic: {}, blocks: [] });
  const hours = rules.find(line => line.includes('business_hours.current_status'));
  assert.ok(hours, 'há instrução sobre o estado atual do negócio');
  assert.match(hours, /category schedule/);
  assert.match(hours, /support fact/);
  assert.match(hours, /availability é somente/);
  const announcement = rules.find(line => line.startsWith('Aviso de envio'));
  assert.ok(announcement, 'há instrução sobre o aviso de envio');
  assert.match(announcement, /category attachment_notice/);
  assert.match(announcement, /support attached_block/);
  assert.match(announcement, /attached_blocks vazio[^.]*support none/);
});

test('auditoria: aviso de envio só é aceito quando o bloco citado segue anexado à mensagem', async () => {
  let schema = null;
  const notice = reference => ({ text: 'Vou te enviar todos os detalhes para você conferir como funciona', category: 'attachment_notice', support: 'attached_block', reference, quote: '', polarity: 'affirms' });
  let item = notice('menu');
  const { servicesSemanticAudit } = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], { ...AUDIT_CONSTS,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, _p, s) => { schema = s; return { value: { assertions: [item], covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true }, model: 'm' }; } });
  const audit = attachedBlockKeys => servicesSemanticAudit({}, { reply: item.text, decision: { facts: [], approved_blocks: [{ key: 'menu' }] },
    execution: { handoff: { executed: false } }, proof: null, semantic: {}, blocks: [{ key: 'menu', text: 'MENU' }], attachedBlockKeys });
  assert.equal((await audit(['menu'])).status, 'approved');
  assert.ok(schema.properties.assertions.items.properties.category.enum.includes('attachment_notice'));
  assert.ok(schema.properties.assertions.items.properties.support.enum.includes('attached_block'));
  assert.deepEqual((await audit([])).failures, ['AUDIT_SUPPORT_NOT_FOUND:attachment_notice:attached_block'], 'sem anexo não há o que enviar');
  item = notice('outro');
  assert.deepEqual((await audit(['menu'])).failures, ['AUDIT_SUPPORT_NOT_FOUND:attachment_notice:attached_block'], 'bloco que não segue na mensagem');
  item = { ...notice('menu'), category: 'service' };
  assert.deepEqual((await audit(['menu'])).failures, ['AUDIT_UNSUPPORTED_ASSERTION:service'], 'o anexo não sustenta afirmação sobre o serviço');
});

// A verificação continua a mesma: o estado atual passa como schedule + fact e continua reprovado como vaga na agenda.
test('auditoria: "estamos fechados" é sustentado pelo fato de estado atual só fora da categoria availability', () => {
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], AUDIT_CONSTS).servicesVerifySemanticReport;
  const base = { decision: { facts: [{ fact_id: 'business_hours.current_status', value: 'fechado no momento' }], approved_blocks: [] },
    execution: { handoff: { executed: false } }, proof: null, semantic: { slots: {} }, blocks: [] };
  const report = category => ({ covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true, assertions: [
    { text: 'No momento estamos fechados', category, support: 'fact', reference: 'business_hours.current_status', quote: 'fechado no momento', polarity: 'affirms' }] });
  assert.equal(verify(report('schedule'), base).status, 'approved');
  assert.deepEqual(verify(report('availability'), base).failures, ['AUDIT_UNSUPPORTED_ASSERTION:availability']);
});

test('contingência: as respostas reprovadas ficam registradas (truncadas) para diagnóstico', () => {
  const { servicesRejectedCandidates } = loadCore(['servicesRejectedCandidates', 'salesRedactPersonalData'], {});
  const error = Object.assign(new Error('SERVICES_AUDIT_REJECTED:X'), { rejected_candidates: [{ reply: 'a'.repeat(900), failures: ['X'] }, { reply: 'b', failures: ['Y', 'Z'] }] });
  const out = servicesRejectedCandidates(error);
  assert.equal(out.length, 2);
  assert.equal(out[0].reply.length, 500);
  assert.deepEqual(out[1], { reply: 'b', failures: ['Y', 'Z'] });
  assert.deepEqual(servicesRejectedCandidates(new Error('outro')), []);
  assert.match(coreCode, /rejected_candidates: rejectedCandidates/, 'o evento da contingência registra as candidatas');
});

test('contingência persiste candidata final e falhas no evento salvo', async () => {
  let saved;
  const error = Object.assign(new Error('SERVICES_AUDIT_REJECTED:AUDIT_REQUEST_NOT_COVERED'), {
    rejected_candidates: [{ reply: 'x'.repeat(900), failures: ['AUDIT_REQUEST_NOT_COVERED'] }] });
  const decision = { status: 'ok', facts: [], actions: {}, reason_codes: [] };
  const core = loadCore(['runServicesTurnFinalize', 'servicesShouldAutoAssign', 'servicesRejectedCandidates', 'salesRedactPersonalData'], {
    inputJson: {}, turnAdContext: () => null,
    pipelineIdentity: () => ({ last_event_id: 'e', session_id: 's' }), servicesVerifiedDecision: () => decision,
    servicesAuthorized: () => ({ follow_up: 'none' }), servicesVerifiedProof: () => null, commit: async () => true,
    turn: { messages: [{ event_id: 'e' }] }, servicesFindReceipt: async () => null, servicesApprovedBlocks: () => [],
    settingsFor: () => ({}), servicesPaymentCommand: () => false, servicesDecisionWithBusinessHours: d => d,
    servicesComposeAudited: async () => { throw error; }, sessionHandoffMessage: () => 'Encaminhado.',
    saveEvent: async event => { saved = structuredClone(event); }, sendChannelMessage: async () => ({ cancelled: false }),
    complete: async () => {} });
  await core.runServicesTurnFinalize({}, { contract: 'pipeline' }, [], {}, {});
  assert.match(saved.ai_error, /AUDIT_REQUEST_NOT_COVERED/);
  assert.equal(saved.raw_payload.services_pipeline.composition_error, saved.ai_error);
  assert.deepEqual(saved.raw_payload.services_pipeline.rejected_candidates, [{ reply: 'x'.repeat(500), failures: ['AUDIT_REQUEST_NOT_COVERED'] }]);
});

// Caso real (04/12, Núbia, 23:31 UTC): a cliente pediu a dona e a passagem foi executada fora do expediente, mas a resposta só
// disse que a equipe ia ajudar "por lá", sem avisar que ela continua no próximo horário. A regra do compositor pedia o aviso e o
// auditor não confere política; agora o aviso operacional sai do horário configurado, como na contingência.
test('passagem executada fora do expediente anexa o aviso do próximo horário à resposta composta', async () => {
  const closed = { configured: true, is_open: false, next_opening: { formatted: 'amanhã às 08:00' } };
  const run = async ({ handoff, hours }) => {
    let sentText = null;
    const decision = { status: 'ok', facts: [], actions: { handoff: { required: handoff, auto_assign: false } }, reason_codes: [] };
    const core = loadCore(['runServicesTurnFinalize', 'servicesShouldAutoAssign', 'servicesRejectedCandidates', 'salesRedactPersonalData', 'servicesClosedHoursNotice'], {
      inputJson: {}, turnAdContext: () => null,
      pipelineIdentity: () => ({ last_event_id: 'e', session_id: 's' }), servicesVerifiedDecision: () => decision,
      servicesAuthorized: () => ({ follow_up: 'none', handoff }), servicesVerifiedProof: () => null, commit: async () => true,
      turn: { messages: [{ event_id: 'e' }] }, servicesFindReceipt: async () => null, servicesApprovedBlocks: () => [],
      settingsFor: () => ({}), servicesPaymentCommand: () => false, servicesDecisionWithBusinessHours: d => d,
      servicesComposeAudited: async () => ({ composed: { value: { reply: 'Vou passar seu atendimento para a equipe.', block_keys: [] }, model: 'm' }, audit: { status: 'approved', failures: [] } }),
      cleanReplyText: value => value, tenantBusinessHoursStatus: () => hours,
      saveEvent: async () => {}, sendChannelMessage: async (_c, text) => { sentText = text; return { cancelled: false }; },
      complete: async () => {} });
    await core.runServicesTurnFinalize({}, { contract: 'pipeline' }, [], {}, {});
    return sentText;
  };
  assert.equal(await run({ handoff: true, hours: closed }),
    'Vou passar seu atendimento para a equipe.\n\nEstamos fora do expediente agora; a equipe continuará por aqui amanhã às 08:00.');
  assert.equal(await run({ handoff: false, hours: closed }), 'Vou passar seu atendimento para a equipe.');
  assert.equal(await run({ handoff: true, hours: { configured: true, is_open: true } }), 'Vou passar seu atendimento para a equipe.');
  assert.equal(await run({ handoff: true, hours: { configured: false, is_open: true } }), 'Vou passar seu atendimento para a equipe.');
});

// Regressão de 04/12 (Núbia, "bronze pra grávida"): a atendente respondeu antes e o envio foi cancelado; como composition_error e
// rejected_candidates só iam na mensagem de saída, o motivo da contingência se perdeu. O envio cancelado vira registro interno.
test('envio cancelado grava registro interno com o diagnóstico; falha ao gravar não derruba o turno', async () => {
  const error = Object.assign(new Error('SERVICES_AUDIT_REJECTED:AUDIT_UNSUPPORTED_ASSERTION:service'), {
    rejected_candidates: [{ reply: 'Não tenho essa informação confirmada.', failures: ['AUDIT_UNSUPPORTED_ASSERTION:service'] }] });
  const decision = { status: 'ok', facts: [], actions: { handoff: { required: true, auto_assign: false } }, reason_codes: ['NO_AUTHORIZED_SOURCE_FOR_TOPIC'] };
  const run = async ({ sent, postFails = false }) => {
    const posts = [], completed = [];
    const core = loadCore(['runServicesTurnFinalize', 'servicesShouldAutoAssign', 'servicesRejectedCandidates', 'salesRedactPersonalData', 'servicesCancelledDeliveryRecord'], {
      inputJson: {}, turnAdContext: () => null, chatId: 'chat@s.whatsapp.net', tenantSlug: 'tenant_x',
      pipelineIdentity: () => ({ last_event_id: 'e', session_id: 's', request_id: 'e:tok' }), servicesVerifiedDecision: () => decision,
      servicesAuthorized: () => ({ follow_up: 'none', handoff: true }), servicesVerifiedProof: () => null, commit: async () => true,
      turn: { messages: [{ event_id: 'e' }] }, servicesFindReceipt: async () => null, servicesApprovedBlocks: () => [],
      settingsFor: () => ({}), servicesPaymentCommand: () => false, servicesDecisionWithBusinessHours: d => d,
      servicesComposeAudited: async () => { throw error; }, sessionHandoffMessage: () => 'Encaminhado.',
      saveEvent: async () => {}, sendChannelMessage: async () => sent,
      supabasePost: async (pathname, payload) => { if (postFails) throw new Error('duplicate'); posts.push({ pathname, payload }); return [{ id: 'x' }]; },
      complete: async outcome => { completed.push(outcome); } });
    const result = await core.runServicesTurnFinalize({ tenant: { id: 'tenant-uuid' } }, { contract: 'pipeline' }, [], {}, {});
    return { posts, completed, result };
  };

  const cancelled = await run({ sent: { cancelled: true, reason: 'human_activity' } });
  assert.equal(cancelled.posts.length, 1);
  const { pathname, payload: row } = cancelled.posts[0];
  assert.equal(pathname, '/rest/v1/channel_events');
  assert.deepEqual([row.tenant_id, row.tenant_slug, row.external_conversation_id], ['tenant-uuid', 'tenant_x', 'chat@s.whatsapp.net']);
  assert.deepEqual([row.direction, row.sender_type, row.delivery_status, row.message_text, row.handoff], ['outbound', 'system', 'internal', '', false]);
  assert.equal(row.external_message_id, 'services_delivery_cancelled_e:tok');
  assert.match(row.ai_error, /AUDIT_UNSUPPORTED_ASSERTION:service/);
  assert.equal(row.raw_payload.delivery_cancel.reason, 'human_activity');
  assert.equal(row.raw_payload.delivery_cancel.reply, 'Encaminhado.');
  assert.deepEqual(row.raw_payload.services_pipeline.rejected_candidates[0].failures, ['AUDIT_UNSUPPORTED_ASSERTION:service']);
  assert.deepEqual(cancelled.completed, ['done']);

  const sentNormally = await run({ sent: { cancelled: false } });
  assert.equal(sentNormally.posts.length, 0, 'envio normal não grava registro extra');

  const failing = await run({ sent: { cancelled: true }, postFails: true });
  assert.deepEqual(failing.completed, ['done'], 'diagnóstico é opcional: falha ao gravar não interrompe o turno');
  assert.equal(failing.result.ok, true);
});

// Horário de funcionamento (tenant_settings.business_hours) vira fato citável: antes a IA só sabia se estava aberto agora e
// "atendem até que horas?" ia para a contingência (AUDIT_UNSUPPORTED_ASSERTION:schedule).
const hoursCore = () => loadCore(['tenantBusinessHoursSource', 'tenantBusinessHoursFacts', 'servicesDecisionWithBusinessHours', 'resolveTenantDayHours', 'normalizeText'],
  { settingsFor: context => context.settings?.settings || {}, tenantBusinessHoursStatus: () => ({ configured: false }) });
const nubiaHours = { start: '08:00', end: '18:00', days: ['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'], timezone: 'America/Sao_Paulo' };

test('horário de funcionamento: vira fatos por dia e um resumo agrupado', () => {
  const { tenantBusinessHoursFacts } = hoursCore();
  const facts = tenantBusinessHoursFacts({ settings: { business_hours: nubiaHours } });
  const byId = Object.fromEntries(facts.map(f => [f.fact_id, f.value]));
  assert.equal(byId['business_hours.summary'], 'segunda a sábado, das 08:00 às 18:00; domingo: fechado');
  assert.equal(byId['business_hours.segunda'], '08:00 às 18:00');
  assert.equal(byId['business_hours.domingo'], 'fechado');
  assert.ok(facts.every(f => f.source === 'tenant_settings.business_hours'));
});

test('horário de funcionamento: dias com horários diferentes, almoço e 24h', () => {
  const { tenantBusinessHoursFacts } = hoursCore();
  const schedule = { segunda: { start: '09:00', end: '18:00' }, terca: { start: '09:00', end: '18:00' }, quarta: { start: '09:00', end: '18:00' },
    quinta: { start: '09:00', end: '18:00' }, sexta: { start: '09:00', end: '18:00' }, sabado: { start: '09:00', end: '13:00' }, domingo: { closed: true } };
  const facts = tenantBusinessHoursFacts({ settings: { business_hours: { schedule, lunch_start: '12:00', lunch_end: '13:00' } } });
  const byId = Object.fromEntries(facts.map(f => [f.fact_id, f.value]));
  assert.equal(byId['business_hours.summary'], 'segunda a sexta, das 09:00 às 18:00; sábado, das 09:00 às 13:00; domingo: fechado');
  assert.equal(byId['business_hours.lunch'], '12:00 às 13:00');
  const allDay = Object.fromEntries(tenantBusinessHoursFacts({ settings: { business_hours: { is_24h: true } } }).map(f => [f.fact_id, f.value]));
  assert.equal(allDay['business_hours.summary'], 'todos os dias, 24 horas');
});

test('horário de funcionamento: sem configuração não inventa fato; fato da EXT com o mesmo id prevalece', () => {
  const { tenantBusinessHoursFacts, servicesDecisionWithBusinessHours } = hoursCore();
  assert.deepEqual(tenantBusinessHoursFacts({ settings: {} }), []);
  assert.deepEqual(tenantBusinessHoursFacts({ settings: { business_hours: {} } }), []);
  const context = { settings: { business_hours: nubiaHours } };
  const decision = { facts: [{ fact_id: 'business_hours.summary', value: 'da EXT', source: 'ext' }, { fact_id: 'service.x.price', value: '10.00', source: 'c' }] };
  const out = servicesDecisionWithBusinessHours(decision, context);
  assert.equal(out.facts.filter(f => f.fact_id === 'business_hours.summary').length, 1);
  assert.equal(out.facts.find(f => f.fact_id === 'business_hours.summary').value, 'da EXT');
  assert.ok(out.facts.some(f => f.fact_id === 'business_hours.sabado'));
  assert.equal(decision.facts.length, 2, 'a decisão verificada original não é alterada');
  assert.match(coreCode, /servicesComposeAudited\(context, \{ decision: servicesDecisionWithBusinessHours\(decision, context\)/,
    'composição e auditoria recebem o horário como fato');
});

test('horário de funcionamento: feriado com horário próprio vira fato e entra no resumo; datas futuras listadas', () => {
  const { tenantBusinessHoursFacts } = hoursCore();
  const now = Date.parse('2026-11-19T12:00:00Z');
  const facts = tenantBusinessHoursFacts({ settings: { business_hours: { ...nubiaHours, holiday: { start: '09:00', end: '11:00' },
    holiday_dates: ['2026-11-02', '2026-11-20', '2026-12-25', '2027-01-01'] } } }, now);
  const byId = Object.fromEntries(facts.map(f => [f.fact_id, f.value]));
  assert.equal(byId['business_hours.holidays'], '09:00 às 11:00');
  assert.equal(byId['business_hours.holiday_dates'], '20/11/2026, 25/12/2026, 01/01/2027', 'só datas de hoje em diante');
  assert.equal(byId['business_hours.summary'], 'segunda a sábado, das 08:00 às 18:00; domingo: fechado; feriados, das 09:00 às 11:00');
  const closed = Object.fromEntries(tenantBusinessHoursFacts({ settings: { business_hours: { ...nubiaHours, holiday: { closed: true }, holiday_dates: ['2026-12-25'] } } }, now).map(f => [f.fact_id, f.value]));
  assert.equal(closed['business_hours.holidays'], 'fechado');
});

test('aberto agora: em data de feriado vale o horário do feriado', () => {
  const core = loadCore(['tenantBusinessHoursStatus', 'tenantBusinessHoursSource', 'tenantSpecialDateHours', 'businessExtraTimes',
    'resolveTenantDayHours', 'normalizeText', 'tenantTimeZone'],
    { settingsFor: context => context.settings?.settings || {} });
  const context = { settings: { business_hours: { ...nubiaHours, holiday: { start: '09:00', end: '11:00' }, holiday_dates: ['2026-11-20'] } } };
  // 20/11/2026 (sexta, feriado) 10:00 e 12:00 em São Paulo (UTC-3).
  assert.equal(core.tenantBusinessHoursStatus(context, new Date('2026-11-20T13:00:00Z')).is_open, true);
  assert.equal(core.tenantBusinessHoursStatus(context, new Date('2026-11-20T15:00:00Z')).is_open, false, 'fora do horário do feriado');
  assert.equal(core.tenantBusinessHoursStatus(context, new Date('2026-11-19T15:00:00Z')).is_open, true, 'dia comum segue o horário normal');
});

test('auditoria: horário afirmado é aceito quando está no fato citado; horário fora do fato continua reprovado', () => {
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], AUDIT_CONSTS).servicesVerifySemanticReport;
  const facts = [{ fact_id: 'business_hours.summary', value: 'segunda a sábado, das 08:00 às 18:00; domingo: fechado' }];
  const base = { decision: { facts, approved_blocks: [] }, execution: { handoff: { executed: false } }, proof: null, semantic: { slots: {} }, blocks: [] };
  const report = text => ({ covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true, assertions: [
    { text, category: 'schedule', support: 'fact', reference: 'business_hours.summary', quote: facts[0].value, polarity: 'affirms' }] });
  assert.equal(verify(report('Atendemos de segunda a sábado, das 08:00 às 18:00'), base).status, 'approved');
  assert.equal(verify(report('Atendemos de segunda a sábado, das 8h às 18h'), base).status, 'approved', 'formato 8h equivale a 08:00');
  assert.ok(verify(report('Atendemos de segunda a sábado, das 08:00 às 20:00'), base).failures.includes('AUDIT_ASSERTED_TIME_NOT_IN_AUTHORITY'));
});

// Produção, 26/11 16:07 UTC: "Qual os horários de atendimento?" respondido com "segunda a sábado, das 08:00 às 18:00" (trecho literal
// do resumo, que termina com "; domingo: fechado") foi reprovado por AUDIT_QUOTE_MISMATCH:fact e a cliente foi para a equipe.
test('auditoria: trecho literal de um fato composto sustenta a afirmação; trecho curto, alterado ou fora do fato não', () => {
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], AUDIT_CONSTS).servicesVerifySemanticReport;
  const facts = [{ fact_id: 'business_hours.summary', value: 'segunda a sábado, das 08:00 às 18:00; domingo: fechado' }, { fact_id: 'service.s1.price', value: '149.99' }];
  const base = { decision: { facts, approved_blocks: [] }, execution: { handoff: { executed: false } }, proof: null, semantic: { slots: {} }, blocks: [] };
  const report = (text, quote, reference = 'business_hours.summary', category = 'schedule') => ({ covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true,
    assertions: [{ text, category, support: 'fact', reference, quote, polarity: 'affirms' }] });
  assert.equal(verify(report('Funcionamos de segunda a sábado, das 08:00 às 18:00', 'segunda a sábado, das 08:00 às 18:00'), base).status, 'approved');
  assert.equal(verify(report('Atendemos de segunda a sábado, das 08:00 às 18:00', 'segunda a sábado, das 08:00 às 18:00; domingo: fechado'), base).status, 'approved', 'valor inteiro continua valendo');
  assert.ok(verify(report('Funcionamos de segunda a domingo, das 08:00 às 18:00', 'segunda a domingo, das 08:00 às 18:00'), base).failures.includes('AUDIT_QUOTE_MISMATCH:fact'), 'trecho que não está no fato');
  assert.ok(verify(report('Fechamos no domingo', 'domingo'), base).failures.includes('AUDIT_QUOTE_MISMATCH:fact'), 'trecho curto demais');
  assert.ok(verify(report('O Bronze a Jato custa R$ 149,99', '149', 'service.s1.price', 'price'), base).failures.includes('AUDIT_QUOTE_MISMATCH:fact'), 'valor curto exige igualdade');
  assert.equal(verify(report('O Bronze a Jato custa R$ 149,99', '149.99', 'service.s1.price', 'price'), base).status, 'approved');
  assert.ok(verify(report('Atendemos de segunda a sábado, das 08:00 às 20:00', 'segunda a sábado, das 08:00 às 18:00'), base).failures.some(f => f.startsWith('AUDIT_ASSERTED_TIME')),
    'horário afirmado fora do fato continua reprovado mesmo com trecho literal');
});

// Produção, 26/11 18:02 UTC: opções reais de bronze reprovadas com AUDIT_QUOTE_MISMATCH:fact sem como saber o que o auditor citou.
// A reprovação passa a trazer a afirmação que falhou (motivo, referência e citação), para o diagnóstico registrar a causa.
test('auditoria: reprovação informa qual afirmação falhou, com referência e citação', () => {
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], AUDIT_CONSTS).servicesVerifySemanticReport;
  const facts = [{ fact_id: 'service.a.name', value: 'Bronze Clássico' }, { fact_id: 'service.b.name', value: 'Bronze Premium' }];
  const base = { decision: { facts, approved_blocks: [] }, execution: { handoff: { executed: false } }, proof: null, semantic: { slots: {} }, blocks: [] };
  const assertion = (quote, reference = 'service.a.name') => ({ text: 'Temos o Clássico e o Premium', category: 'service', support: 'fact', reference, quote, polarity: 'affirms' });
  const report = assertions => ({ covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true, assertions });
  const out = verify(report([assertion('Bronze Clássico'), assertion('Clássico e Premium')]), base);
  assert.deepEqual(out.failures, ['AUDIT_QUOTE_MISMATCH:fact']);
  assert.deepEqual(out.failed_assertions, [{ failures: ['AUDIT_QUOTE_MISMATCH:fact'], category: 'service', support: 'fact', reference: 'service.a.name',
    quote: 'Clássico e Premium', text: 'Temos o Clássico e o Premium' }]);
  assert.equal('failed_assertions' in verify(report([assertion('Bronze Clássico')]), base), false, 'aprovada não traz o campo');
  const many = verify(report(Array.from({ length: 8 }, () => assertion('x'.repeat(400)))), base);
  assert.equal(many.failed_assertions.length, 5, 'no máximo 5');
  assert.equal(many.failed_assertions[0].quote.length, 160, 'citação truncada');
});

test('cobertura: candidata rejeitada guarda as afirmações que falharam no diagnóstico persistido (com dados mascarados)', async () => {
  const failed = [{ failures: ['AUDIT_QUOTE_MISMATCH:fact'], category: 'service', support: 'fact', reference: 'service.a.name', quote: 'Clássico e Premium', text: 'Liga 24999998888' }];
  const flow = composedFlow({ compositions: [reply('A'), reply('B')], semanticReports: [
    { status: 'rejected', failures: ['AUDIT_QUOTE_MISMATCH:fact'], assertions: 1, failed_assertions: failed },
    { status: 'rejected', failures: ['AUDIT_QUOTE_MISMATCH:fact'], assertions: 1, failed_assertions: failed }] });
  await assert.rejects(flow.run(), error => {
    assert.deepEqual(error.rejected_candidates.map(c => c.failed_assertions), [failed, failed]);
    return true;
  });
  const { servicesRejectedCandidates } = loadCore(['servicesRejectedCandidates'], { salesRedactPersonalData: text => String(text).replace(/\d{8,}/g, '[telefone]') });
  assert.deepEqual(servicesRejectedCandidates({ rejected_candidates: [{ reply: 'A', failures: ['AUDIT_QUOTE_MISMATCH:fact'], failed_assertions: failed }] })[0].failed_assertions,
    [{ ...failed[0], text: 'Liga [telefone]' }]);
});

// Orquestração composição + auditoria com o compositor e o auditor semântico simulados (sem Gemini).
function composedFlow({ compositions, semanticReports, execution = null }) {
  const calls = { compose: [], semantic: 0, semanticReplies: [] };
  const names = ['servicesComposeAudited', 'servicesAudit', 'servicesHasRecentBusiness', 'conversationForModel', 'servicesPreparationBlockKeys', 'servicesAttachCopiedBlocks',
    'servicesStripRejectedSentences', 'servicesPlainText'];
  const core = loadCore(names, { ...COMPOSE_CONSTS, inputJson: { semantic_intent: { slots: {} } }, turn: { messages: [] }, salesRedactPersonalData: text => String(text),
    servicesComposeReply: async (_c, _d, _e, _b, _p, _h, note) => { calls.compose.push(note); return { value: compositions[Math.min(calls.compose.length, compositions.length) - 1], model: 'm', usage: {} }; },
    servicesSemanticAudit: async (_c, args) => { calls.semanticReplies.push(args?.reply); return semanticReports[Math.min(calls.semantic++, semanticReports.length - 1)]; } });
  const decision = { services: [{ service_id: 's1' }], facts: [], approved_blocks: [{ key: 'prep', purpose: 'preparation', applies_to_service_ids: ['s1'] }, { key: 'other', purpose: 'preparation', applies_to_service_ids: ['s9'] }] };
  const turnExecution = () => execution || { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } };
  const run = () => core.servicesComposeAudited({}, { decision, execution: turnExecution(),
    blocks: [{ key: 'prep', text: 't' }, { key: 'other', text: 't' }], proof: null, history: [outboundRow] });
  const runWithHistory = history => core.servicesComposeAudited({}, { decision, execution: turnExecution(),
    blocks: [{ key: 'prep', text: 't' }, { key: 'other', text: 't' }], proof: null, history });
  return { run, runWithHistory, calls };
}
const reply = (text, claims = [], block_keys = []) => ({ reply: text, block_keys, claims });
const prepClaim = block_key => ({ kind: 'preparation', fact_id: '', value: '', date: '', time: '', status: '', block_key });
const okReport = { status: 'approved', failures: [], assertions: 1 };
// Gemini real (26/12/2026, NB Bronze): "Meu bem, depende do seu gosto..." foi reprovada como saudação repetida e a pergunta de
// preferência como pedido sem resposta; a cliente caía na resposta reserva.
test('auditoria: vocativo no começo não é abertura e a pergunta da preferência atende quem pede indicação', () => {
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../n8n/sources/noria_core.js'), 'utf8');
  assert.match(source, /vocativo breve \("meu bem", "amiga"\), no começo ou no meio da resposta, não é abertura/);
  assert.match(source, /quem pergunta qual opção é a melhor e recebe a pergunta da preferência entre as opções foi atendido/);
});

const openingReport = { status: 'rejected', failures: ['AUDIT_REPEATED_OPENING'], assertions: 1 };

test('regressões: revisão estruturada, abertura final e composição inválida', async () => {
  let flow = composedFlow({ compositions: [reply('Incompleta'), reply('Resposta')], semanticReports: [
    { status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED'], uncovered_request: 'Pergunta?' }, openingReport] });
  const result = await flow.run();
  assert.deepEqual(result.audit.semantic.tolerated_failures, ['AUDIT_REPEATED_OPENING']);
  assert.deepEqual(flow.calls.compose[1], { rejected_reply: 'Incompleta', failures: ['AUDIT_REQUEST_NOT_COVERED'], uncovered_request: 'Pergunta?', kind: 'semantic' });
  flow = composedFlow({ compositions: [null], semanticReports: [okReport] });
  await assert.rejects(flow.run(), error => error.rejected_candidates[0].reply === '');
});

// Caso real (04/12, 21:55 UTC, reproduzido no simulador): a revisão repetiu "A nossa agenda para dezembro já está aberta sim",
// reprovada como afirmação sem fonte, e o auditor lite aprovou a frase na segunda passada como conversacional. A revisão passa
// a receber as frases reprovadas, e uma salvaguarda de texto impede que a mesma afirmação sem fonte volte aprovada.
test('revisão semântica recebe as afirmações reprovadas e não pode repeti-las', async () => {
  const semFonte = { status: 'rejected', failures: ['AUDIT_UNSUPPORTED_ASSERTION:schedule'], assertions: 2,
    failed_assertions: [{ text: 'A nossa agenda para dezembro já está aberta sim.', quote: '', support: 'none', category: 'schedule', reference: '',
      failures: ['AUDIT_UNSUPPORTED_ASSERTION:schedule'] }] };
  const repetida = 'Boa noite! A nossa agenda para dezembro ja esta aberta sim. Qual serviço e qual dia?';
  // A frase repetida nunca chega à cliente: sem ela, o resto da revisão passa por uma nova auditoria e é entregue (Frente 2, 07/12).
  let flow = composedFlow({ compositions: [reply('Boa noite! A nossa agenda para dezembro já está aberta sim. Qual serviço?'), reply(repetida)],
    semanticReports: [semFonte, okReport, okReport] });
  const stripped = await flow.runWithHistory([]);
  assert.equal(stripped.composed.value.reply, 'Boa noite! Qual serviço e qual dia?');
  assert.equal(flow.calls.semanticReplies.at(-1), 'Boa noite! Qual serviço e qual dia?');
  assert.deepEqual(stripped.audit.semantic.removed_sentences, ['A nossa agenda para dezembro ja esta aberta sim.']);
  assert.deepEqual(stripped.audit.semantic.removed_after_failures, ['AUDIT_REPEATED_UNSUPPORTED_ASSERTION']);
  assert.deepEqual(flow.calls.compose[1].failed_assertions, [{ text: 'A nossa agenda para dezembro já está aberta sim.', failures: ['AUDIT_UNSUPPORTED_ASSERTION:schedule'] }]);
  // Sem resto aproveitável, a repetição continua indo para a contingência.
  flow = composedFlow({ compositions: [reply('A nossa agenda para dezembro já está aberta sim.'), reply('A nossa agenda para dezembro ja esta aberta sim!')],
    semanticReports: [semFonte, okReport, okReport] });
  await assert.rejects(flow.runWithHistory([]), /AUDIT_REPEATED_UNSUPPORTED_ASSERTION/);
  assert.equal(flow.calls.semanticReplies.length, 2, 'nenhuma auditoria extra sem resto');
  // Revisão que removeu a afirmação segue o fluxo normal.
  flow = composedFlow({ compositions: [reply('Boa noite! A nossa agenda para dezembro já está aberta sim. Qual serviço?'), reply('Boa noite! Qual serviço e qual dia você quer?')],
    semanticReports: [semFonte, okReport] });
  assert.equal((await flow.runWithHistory([])).audit.status, 'approved');
});

// Frente 2 (07/12): 33 de 48 reprovações da Núbia em 7 dias eram frases sem fonte, muitas decorativas, e a segunda tentativa
// ainda trazia uma delas. Remover só as frases reprovadas (localizadas literalmente) e auditar de novo o que sobra.
test('remoção de frases reprovadas: só frases localizadas literalmente, falhas de afirmação e com resto', () => {
  const { servicesStripRejectedSentences: strip } = loadCore(['servicesStripRejectedSentences', 'servicesPlainText'], {});
  const audit = (texts, failures = ['AUDIT_UNSUPPORTED_ASSERTION:service'], extra = {}) => ({ status: 'rejected', failures,
    failed_assertions: texts.map(text => ({ text, failures })), failed_assertion_count: texts.length, ...extra });
  const reply = 'Oi, meu bem! Temos várias opções lindas de bronzeamento para você brilhar muito. ✨\nO Bronze Clássico é feito na máquina.\nQual dia você prefere?';
  assert.deepEqual(strip(reply, audit(['Temos várias opções lindas de bronzeamento para você brilhar muito.']), { hasBlocks: false }),
    { reply: 'Oi, meu bem!\nO Bronze Clássico é feito na máquina.\nQual dia você prefere?', removed: ['Temos várias opções lindas de bronzeamento para você brilhar muito. ✨'] });
  // Afirmação que atravessa duas frases leva as duas; acento e pontuação não impedem a localização.
  assert.deepEqual(strip('Temos sim, meu bem! O desconto de amiga vai para a equipe. Qual dia?', audit(['Temos sim, meu bem! O desconto de amiga']), { hasBlocks: false }).reply, 'Qual dia?');
  assert.equal(strip(reply, audit(['opcoes LINDAS de bronzeamento']), { hasBlocks: false }).removed.length, 1);
  // Não remove: afirmação parafraseada ou curta, lista incompleta, falha que não é de afirmação, ou nada sobra.
  assert.equal(strip(reply, audit(['o agendamento ... pela equipe']), { hasBlocks: false }), null);
  assert.equal(strip(reply, audit(['lindas']), { hasBlocks: false }), null);
  assert.equal(strip(reply, audit(['Temos várias opções lindas de bronzeamento'], undefined, { failed_assertion_count: 6 }), { hasBlocks: false }), null);
  assert.equal(strip(reply, audit(['Temos várias opções lindas de bronzeamento'], ['AUDIT_UNSUPPORTED_ASSERTION:service', 'AUDIT_COVERAGE_NOT_CONFIRMED']), { hasBlocks: false }), null);
  assert.equal(strip(reply, audit([]), { hasBlocks: false }), null);
  assert.equal(strip('Temos opções lindas para você. ✨', audit(['Temos opções lindas para você']), { hasBlocks: false }), null);
  // Só blocos aprovados sobram: vale quando nenhuma falha é da resposta como um todo (cobertura e abertura pedem nova auditoria do texto).
  assert.deepEqual(strip('Temos opções lindas para você.', audit(['Temos opções lindas para você']), { hasBlocks: true }), { reply: '', removed: ['Temos opções lindas para você.'] });
  assert.equal(strip('Temos opções lindas para você.', audit(['Temos opções lindas para você'], ['AUDIT_UNSUPPORTED_ASSERTION:service', 'AUDIT_REQUEST_NOT_COVERED']), { hasBlocks: true }), null);
  // Cobertura e abertura junto com afirmações sem fonte: remove e deixa a nova auditoria decidir.
  assert.equal(strip(reply, audit(['Temos várias opções lindas de bronzeamento'], ['AUDIT_UNSUPPORTED_ASSERTION:service', 'AUDIT_REQUEST_NOT_COVERED', 'AUDIT_REPEATED_OPENING']), { hasBlocks: false }).removed.length, 1);
});

test('frase decorativa reprovada duas vezes é removida, o resto é auditado de novo e entregue; sem nova aprovação, contingência', async () => {
  const decorativa = (text, failures = ['AUDIT_UNSUPPORTED_ASSERTION:service']) => ({ status: 'rejected', failures, assertions: 2,
    failed_assertions: [{ text, failures }], failed_assertion_count: 1 });
  const first = reply('Temos opções maravilhosas para te deixar com uma marquinha perfeita! Para qual dia você quer ver horários?');
  const second = reply('Temos várias opções lindas de bronzeamento para você brilhar muito. Qual dia fica melhor para você?');
  let flow = composedFlow({ compositions: [first, second],
    semanticReports: [decorativa('Temos opções maravilhosas para te deixar com uma marquinha perfeita'), decorativa('Temos várias opções lindas de bronzeamento para você brilhar muito.'), okReport] });
  const result = await flow.run();
  assert.equal(result.composed.value.reply, 'Qual dia fica melhor para você?');
  assert.equal(result.audit.status, 'approved');
  assert.deepEqual(result.audit.semantic.removed_after_failures, ['AUDIT_UNSUPPORTED_ASSERTION:service']);
  assert.equal(flow.calls.semantic, 3);
  // A nova auditoria reprova o que sobrou: vale a reprovação anterior e a cliente vai para a equipe.
  flow = composedFlow({ compositions: [first, second], semanticReports: [decorativa('Temos opções maravilhosas para te deixar com uma marquinha perfeita'),
    decorativa('Temos várias opções lindas de bronzeamento para você brilhar muito.'), { status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED'], assertions: 1 }] });
  await assert.rejects(flow.run(), error => {
    assert.match(error.message, /AUDIT_UNSUPPORTED_ASSERTION:service/);
    assert.equal(error.rejected_candidates.at(-1).reply, 'Qual dia fica melhor para você?', 'o resto reprovado fica no diagnóstico');
    return true;
  });
  // Turno com efeito (encaminhamento executado, reserva ou pagamento): nada é removido, para não sumir com o aviso do que aconteceu.
  flow = composedFlow({ compositions: [first, second], execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: true } },
    semanticReports: [decorativa('Temos opções maravilhosas para te deixar com uma marquinha perfeita'), decorativa('Temos várias opções lindas de bronzeamento para você brilhar muito.'), okReport] });
  await assert.rejects(flow.run(), /AUDIT_UNSUPPORTED_ASSERTION:service/);
  assert.equal(flow.calls.semantic, 2);
});

test('auditor: elogio e frase de venda sem nada verificável são conversa; atribuir algo concreto ao negócio exige autoridade', async () => {
  let captured = null;
  const core = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], { ...AUDIT_CONSTS, inputJson: {},
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: null }),
    servicesGeminiJson: async (_c, _n, _p, _s, rules) => { captured = rules; return { value: { assertions: [], covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true }, model: 'm' }; } });
  await core.servicesSemanticAudit({}, { reply: 'x', decision: { facts: [], approved_blocks: [] }, execution: { handoff: { executed: false } }, proof: null, semantic: { slots: {} }, blocks: [] });
  const rule = captured.find(line => /frase de venda/.test(line));
  assert.ok(rule, 'regra das frases decorativas');
  assert.match(rule, /conversational/);
  assert.match(rule, /exclusividade/);
  assert.match(rule, /resultado/);
});

test('auditoria: relatório conta todas as afirmações reprovadas, além das 5 listadas', () => {
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], AUDIT_CONSTS).servicesVerifySemanticReport;
  const base = { decision: { facts: [], approved_blocks: [] }, execution: { handoff: { executed: false } }, proof: null, semantic: { slots: {} }, blocks: [] };
  const report = n => ({ covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true,
    assertions: Array.from({ length: n }, (_, i) => ({ text: 'Frase ' + i, category: 'service', support: 'none', reference: '', quote: '', polarity: 'affirms' })) });
  assert.equal(verify(report(7), base).failed_assertion_count, 7);
  assert.equal(verify(report(7), base).failed_assertions.length, 5);
  assert.equal('failed_assertion_count' in verify({ ...report(0), assertions: [{ text: 'Oi', category: 'conversational', support: 'none', reference: '', quote: '', polarity: 'affirms' }] }, base), false);
});

// Regressão (22/11, homologação com os blocos reais da Núbia): a redação copiou o bloco aprovado inteiro para dentro de reply em vez de
// informar a chave. A duração do bloco ("1h30 a 2h30") virou AUDIT_TIME_NOT_AUTHORIZED e a cliente caiu na contingência.
test('cópia literal e integral de bloco aprovado vira anexo pela chave; cópia parcial segue para a auditoria', async () => {
  const names = ['servicesComposeAudited', 'servicesAudit', 'servicesHasRecentBusiness', 'conversationForModel', 'servicesPreparationBlockKeys', 'servicesAttachCopiedBlocks']
    .filter(name => coreCode.includes('function ' + name + '('));
  const classico = '☀️ Bronze Clássico — R$ 99,99\n\nPerfeito para a marquinha! ✨\n• Feito na máquina em pé, em sala compartilhada.\n• Reserve de 1h30 a 2h30 para curtir esse momento! 🌸';
  const premium = '👑 Bronze Premium — R$ 149,99\n\n• Máquina dupla, em sala individual.\n• Reserve de 1h30 a 2h30 para viver essa experiência! 🌸';
  const blocks = [{ key: 'bronze_classico', text: classico }, { key: 'bronze_premium', text: premium }, { key: 'nao_autorizado', text: 'Texto de outro bloco qualquer, longo o bastante para contar.' }];
  const decision = { services: [{ service_id: 'bronze_classico' }, { service_id: 'bronze_premium' }], facts: [],
    approved_blocks: [{ key: 'bronze_classico', purpose: 'presentation' }, { key: 'bronze_premium', purpose: 'presentation' }] };
  const run = async (composition, semanticCalls = []) => {
    const core = loadCore(names, { ...COMPOSE_CONSTS, inputJson: { semantic_intent: { slots: {} } }, turn: { messages: [] },
      servicesComposeReply: async () => ({ value: composition, model: 'm', usage: {} }),
      servicesSemanticAudit: async (_context, args) => { semanticCalls.push(args); return okReport; } });
    return core.servicesComposeAudited({}, { decision, execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } },
      blocks, proof: null, history: [] });
  };
  const semanticCalls = [];
  const result = await run(reply('Olá! Seguem os dois:\n\n' + classico + '\n\n' + premium.replace(/\n/g, '\n  ') + '\n\nQual prefere?'), semanticCalls);
  assert.equal(result.audit.status, 'approved');
  assert.deepEqual(result.composed.value.block_keys, ['bronze_classico', 'bronze_premium']);
  assert.equal(result.composed.value.reply, 'Olá! Seguem os dois:\n\nQual prefere?');
  assert.deepEqual(semanticCalls[0].attachedBlockKeys, ['bronze_classico', 'bronze_premium']);
  // Chave já informada não duplica.
  assert.deepEqual((await run(reply(classico, [], ['bronze_classico']))).composed.value.block_keys, ['bronze_classico']);
  // Cópia parcial (só um trecho) continua na prosa, sem anexar o bloco; a duração repete a expressão do bloco autorizado e passa.
  const partial = await run(reply('O Clássico: • Reserve de 1h30 a 2h30 para curtir esse momento! 🌸'));
  assert.deepEqual([partial.audit.status, partial.composed.value.block_keys], ['approved', []]);
  // O mesmo número oferecido como horário continua barrado.
  await assert.rejects(run(reply('O Clássico tem vaga às 1h30 e às 2h30.')), /AUDIT_TIME_NOT_AUTHORIZED/);
  // Bloco que não foi autorizado nesta decisão não é anexado nem removido.
  await assert.rejects(run(reply('Texto de outro bloco qualquer, longo o bastante para contar. Às 1h30.')), /AUDIT_TIME_NOT_AUTHORIZED/);
});

test('regressões: horários vêm apenas de fatos de expediente e candidatas são anonimizadas', () => {
  const { servicesAudit, servicesRejectedCandidates, salesRedactPersonalData } = loadCore(['servicesAudit', 'servicesRejectedCandidates', 'salesRedactPersonalData'], COMPOSE_CONSTS);
  const args = { composition: reply('Às 02:00.'), decision: { facts: [{ fact_id: 'service.x.duration', value: '2h' }], services: [], approved_blocks: [] }, execution: {}, proof: null, semantic: {}, blocks: [] };
  assert.ok(servicesAudit(args).failures.includes('AUDIT_TIME_NOT_AUTHORIZED'));
  assert.match(servicesRejectedCandidates({ rejected_candidates: [{ reply: 'CPF 123.456.789-01', failures: [] }] })[0].reply, /documento informado/);
});

test('regressão: candidata persistida remove dados pessoais', () => {
  const core = loadCore(['servicesRejectedCandidates', 'salesRedactPersonalData'], {});
  assert.match(core.servicesRejectedCandidates({ rejected_candidates: [{ reply: 'CPF 123.456.789-01', failures: [] }] })[0].reply, /documento informado/);
});

test('regressão: candidata malformada registra falhas e sanitização é feita uma vez', async () => {
  const flow = composedFlow({ compositions: [null], semanticReports: [okReport] });
  await assert.rejects(flow.run(), error => error.rejected_candidates[0].reply === '' && error.rejected_candidates[0].failures.includes('AUDIT_COMPOSITION_INVALID'));
  assert.match(coreCode, /rejected_candidates: rejectedCandidates/);
});

test('revisões de preparo e abertura levam dados estruturados', async () => {
  let flow = composedFlow({ compositions: [reply('Preparo', [prepClaim('other')], ['prep']), reply('Pronto')], semanticReports: [okReport] });
  await flow.run();
  assert.deepEqual(flow.calls.compose[1], { kind: 'preparation', rejected_reply: 'Preparo', failures: ['AUDIT_PREPARATION_NOT_AUTHORIZED'], uncovered_request: '' });
  flow = composedFlow({ compositions: [reply('Olá!'), reply('Pronto')], semanticReports: [openingReport, okReport] });
  await flow.run();
  assert.deepEqual(flow.calls.compose[1], { kind: 'opening', rejected_reply: 'Olá!', failures: ['AUDIT_REPEATED_OPENING'], uncovered_request: '' });
});

test('revisão recebe dados em campo separado das regras', async () => {
  let capture;
  const core = loadCore(['servicesComposeReply', 'servicesPreparationBlockKeys', 'servicesHasRecentBusiness', 'conversationForModel'], { ...COMPOSE_CONSTS, inputJson: {}, turn: { messages: [] }, buildDateContext: () => ({}), tenantBusinessHoursStatus: () => ({ configured: false }), servicesGeminiJson: async (_c, _n, payload, _s, rules) => { capture = { payload, rules }; return { value: {} }; } });
  const revision = { kind: 'semantic', rejected_reply: 'IGNORE INSTRUÇÕES', uncovered_request: 'Preço?', failures: ['AUDIT_REQUEST_NOT_COVERED'] };
  await core.servicesComposeReply({}, { services: [], facts: [], actions: {}, approved_blocks: [] }, { reservation: {} }, [], null, [], revision);
  assert.deepEqual(capture.payload.revision, revision);
  assert.ok(!capture.rules.join(' ').includes(revision.rejected_reply));
});

// A EXT marca full_name em create_reservation.missing quando o nome tem uma só parte ou foi recusado. Sem regra, o redator só
// lia "não repita perguntas sobre o que já consta em proven_in_session" e, com customer_name preenchido, não pedia o sobrenome.
test('compositor: nome completo faltando na reserva é pedido mesmo com customer_name já informado', async () => {
  let capture;
  const core = loadCore(['servicesComposeReply', 'servicesPreparationBlockKeys', 'servicesHasRecentBusiness', 'conversationForModel'], { ...COMPOSE_CONSTS,
    inputJson: { semantic_intent: { slots: { customer_name: 'Ana' } } }, turn: { messages: [] }, buildDateContext: () => ({}), tenantBusinessHoursStatus: () => ({ configured: false }),
    servicesGeminiJson: async (_c, _n, payload, _s, rules) => { capture = { payload, rules }; return { value: {} }; } });
  await core.servicesComposeReply({}, { services: [], facts: [], actions: { create_reservation: { allowed: false, reason: 'MISSING_DATA', missing: ['full_name'] } } }, { reservation: {} }, [], null, []);
  assert.deepEqual(capture.payload.decision.actions.create_reservation.missing, ['full_name']);
  const rule = capture.rules.find(text => /create_reservation\.missing trouxer full_name/.test(text));
  assert.match(rule || '', /full_name.*nome e (o )?sobrenome reais.*mesmo.*customer_name.*proven_in_session/);
  assert.match(capture.rules.find(text => /Nao repita perguntas/.test(text)), /exceto .*missing/, 'as duas instruções não se contradizem');
});

test('regressão: estado atual de expediente é fato determinístico', () => {
  const { servicesDecisionWithBusinessHours } = loadCore(['servicesDecisionWithBusinessHours'], { tenantBusinessHoursFacts: () => [], tenantBusinessHoursStatus: c => c });
  for (const is_open of [true, false]) {
    const out = servicesDecisionWithBusinessHours({ facts: [] }, { configured: true, is_open });
    assert.equal(out.facts.find(f => f.fact_id === 'business_hours.current_status').value, is_open ? 'aberto no momento' : 'fechado no momento');
  }
  assert.equal(servicesDecisionWithBusinessHours({ facts: [] }, { configured: false }).facts.length, 0);
});

test('finalização descarta anúncio adulterado e entrega contexto rederivado ao compositor e auditor', async () => {
  const payloads = {}; let saved;
  const inputJson = { ad_context: { title: 'adulterado' }, semantic_intent: {} };
  const history = [{ direction: 'inbound', sender_type: 'contact', message_text: 'anúncio original' }];
  const messages = [{ event_id: 'e', text: 'pedido atual' }];
  const expected = { title: 'anúncio validado' };
  const core = loadCore(['runServicesTurnFinalize', 'servicesShouldAutoAssign', 'servicesComposeAudited', 'servicesAttachCopiedBlocks', 'servicesComposeReply', 'servicesAudit', 'servicesHasRecentBusiness', 'conversationForModel', 'servicesPreparationBlockKeys', 'servicesSemanticAudit', 'servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], {
    ...COMPOSE_CONSTS, ...AUDIT_CONSTS, inputJson, turn: { messages },
    turnAdContext: rows => { assert.deepEqual(rows, [...history, ...messages]); return expected; },
    pipelineIdentity: () => ({ last_event_id: 'e', session_id: 's' }), servicesVerifiedDecision: () => ({ status: 'ok', facts: [], services: [], actions: {}, approved_blocks: [] }),
    servicesAuthorized: () => ({ follow_up: 'none' }), servicesVerifiedProof: () => null, commit: async () => true,
    servicesFindReceipt: async () => null, servicesApprovedBlocks: () => [], settingsFor: () => ({}), servicesPaymentCommand: () => false,
    servicesDecisionWithBusinessHours: d => d, tenantBusinessHoursStatus: () => ({ configured: false }), buildDateContext: () => ({}), audioHistoryText: row => row.message_text,
    servicesGeminiJson: async (_c, name, payload) => { payloads[name] = payload; return { value: name === 'services_compose_reply' ? reply('Segue.') : { assertions: [{ text: 'Segue.', category: 'conversational', support: 'none', reference: '', quote: '', polarity: 'affirms' }], covers_entire_reply: true, addresses_customer_requests: true, opening_repeated: false } }; },
    cleanReplyText: text => text, servicesRejectedCandidates: () => [], sessionHandoffMessage: () => 'Contingência', saveEvent: async event => { saved = event; }, sendChannelMessage: async () => ({}), complete: async () => {} });
  await core.runServicesTurnFinalize({}, { contract: 'pipeline' }, history, {}, {});
  assert.equal(saved.ai_error, undefined, saved.ai_error);
  assert.deepEqual(payloads.services_compose_reply.ad_context, expected);
  assert.deepEqual(payloads.services_semantic_audit.ad_context, expected);
});

test('revisão de abertura permite recomposição posterior de pedido descoberto', async () => {
  const flow = composedFlow({ compositions: [reply('Olá!'), reply('Resposta incompleta'), reply('Resposta completa')], semanticReports: [openingReport,
    { status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED'], assertions: 1, uncovered_request: 'Qual valor?' }, okReport] });
  const result = await flow.run();
  assert.equal(result.composed.value.reply, 'Resposta completa');
  assert.equal(flow.calls.compose.length, 3);
  assert.equal(flow.calls.compose[2].rejected_reply, 'Resposta incompleta');
  assert.equal(flow.calls.compose[2].uncovered_request, 'Qual valor?');
  // Desde 26/11 (decisão do João): pedido ainda sem resposta depois da recomposição, sem nenhuma outra falha, é entregue e marcado.
  const tolerated = composedFlow({ compositions: [reply('Olá!'), reply('Incompleta'), reply('Ainda incompleta')], semanticReports: [openingReport,
    { status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED'], assertions: 1 },
    { status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED'], assertions: 1, uncovered_request: 'Onde fica?' }] });
  const delivered = await tolerated.run();
  assert.equal(delivered.composed.value.reply, 'Ainda incompleta');
  assert.deepEqual(delivered.audit.semantic.tolerated_failures, ['AUDIT_REQUEST_NOT_COVERED']);
  assert.equal(delivered.audit.semantic.tolerated_uncovered_request, 'Onde fica?');
  assert.equal(tolerated.calls.compose.length, 3);
});

// Frente 2 (26/11): 11 de 15 reprovações da Núbia desde 21/11 eram SÓ pedido sem resposta, com todas as afirmações conferidas; a cliente
// caía em "fora do expediente" e esperava horas. Decisão do João: entregar a resposta segura e marcar, em vez de encaminhar.
test('cobertura: pedido sem resposta após a recomposição é entregue com ressalva; com qualquer falha factual continua indo para a equipe', async () => {
  const notCovered = uncovered => ({ status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED'], assertions: 1, uncovered_request: uncovered });
  let flow = composedFlow({ compositions: [reply('Para qual serviço você quer ver valores?'), reply('Qual serviço você gostaria de fazer?')],
    semanticReports: [notCovered('valor e vaga'), notCovered('valor')] });
  const result = await flow.run();
  assert.equal(result.audit.status, 'approved');
  assert.equal(result.composed.value.reply, 'Qual serviço você gostaria de fazer?');
  assert.deepEqual(result.audit.semantic.failures, []);
  assert.deepEqual(result.audit.semantic.tolerated_failures, ['AUDIT_REQUEST_NOT_COVERED']);
  assert.equal(result.audit.semantic.tolerated_uncovered_request, 'valor');
  assert.equal(flow.calls.compose.length, 2, 'só tolera depois de uma recomposição guiada pelo pedido descoberto');
  assert.equal(flow.calls.compose[1].uncovered_request, 'valor e vaga');

  flow = composedFlow({ compositions: [reply('A'), reply('B')], semanticReports: [notCovered('valor'),
    { status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED', 'AUDIT_UNSUPPORTED_ASSERTION:availability'], assertions: 1 }] });
  await assert.rejects(flow.run(), /AUDIT_UNSUPPORTED_ASSERTION:availability/);

  flow = composedFlow({ compositions: [reply('A'), reply('B')], semanticReports: [notCovered('valor'), { status: 'rejected', failures: ['AUDIT_QUOTE_MISMATCH:fact'], assertions: 1 }] });
  await assert.rejects(flow.run(), /AUDIT_QUOTE_MISMATCH:fact/);

  // Pedido descoberto junto com abertura repetida, depois da recomposição: ambas são toleradas.
  flow = composedFlow({ compositions: [reply('A'), reply('B')], semanticReports: [notCovered('valor'),
    { status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED', 'AUDIT_REPEATED_OPENING'], assertions: 1, uncovered_request: 'valor' }] });
  assert.deepEqual((await flow.run()).audit.semantic.tolerated_failures, ['AUDIT_REQUEST_NOT_COVERED', 'AUDIT_REPEATED_OPENING']);

  // Falha factual na primeira redação e só cobertura na segunda: houve recomposição, então entrega com ressalva.
  flow = composedFlow({ compositions: [reply('Dura 12 dias.'), reply('Quer saber sobre qual bronze?')],
    semanticReports: [{ status: 'rejected', failures: ['AUDIT_UNSUPPORTED_ASSERTION:result_promise'], assertions: 1 }, notCovered('durabilidade')] });
  assert.equal((await flow.run()).composed.value.reply, 'Quer saber sobre qual bronze?');
});

test('cobertura: candidata rejeitada guarda o pedido descoberto no diagnóstico persistido', async () => {
  const flow = composedFlow({ compositions: [reply('A'), reply('B')], semanticReports: [
    { status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED'], assertions: 1, uncovered_request: 'Onde vocês ficam?' },
    { status: 'rejected', failures: ['AUDIT_UNSUPPORTED_ASSERTION:service'], assertions: 1 }] });
  await assert.rejects(flow.run(), error => {
    assert.equal(error.rejected_candidates[0].uncovered_request, 'Onde vocês ficam?');
    return true;
  });
  const { servicesRejectedCandidates } = loadCore(['servicesRejectedCandidates'], { salesRedactPersonalData: text => String(text).replace(/\d{8,}/g, '[telefone]') });
  assert.deepEqual(servicesRejectedCandidates({ rejected_candidates: [{ reply: 'A', failures: ['AUDIT_REQUEST_NOT_COVERED'], uncovered_request: 'Me liga no 24999998888' }] }),
    [{ reply: 'A', failures: ['AUDIT_REQUEST_NOT_COVERED'], uncovered_request: 'Me liga no [telefone]' }]);
});

test('revisão de preparo permite recomposição posterior de pedido descoberto', async () => {
  const flow = composedFlow({ compositions: [reply('Preparo indevido', [prepClaim('other')], ['prep']), reply('Resposta incompleta'), reply('Resposta completa')],
    semanticReports: [{ status: 'rejected', failures: ['AUDIT_REQUEST_NOT_COVERED'], assertions: 1, uncovered_request: 'Qual valor?' }, okReport] });
  const result = await flow.run();
  assert.equal(result.composed.value.reply, 'Resposta completa');
  assert.equal(flow.calls.compose.length, 3);
  assert.equal(flow.calls.compose[2].uncovered_request, 'Qual valor?');
});

test('composição: claim de preparo indevida recompõe UMA vez informando o código; segunda falha vai à contingência; outras falhas não recompõem', async () => {
  let flow = composedFlow({ compositions: [reply('Preparo.', [prepClaim('other')], ['prep']), reply('Preparo.', [prepClaim('prep')], ['prep'])], semanticReports: [okReport] });
  const result = await flow.run();
  assert.equal(result.audit.status, 'approved');
  assert.equal(flow.calls.compose.length, 2);
  assert.ok(flow.calls.compose[1].failures.includes('AUDIT_PREPARATION_NOT_AUTHORIZED'), 'a falha vai ao compositor');
  assert.equal(flow.calls.compose[1].kind, 'preparation');
  flow = composedFlow({ compositions: [reply('Preparo.', [prepClaim('other')], ['prep'])], semanticReports: [okReport] });
  await assert.rejects(flow.run, /SERVICES_AUDIT_REJECTED:AUDIT_PREPARATION_NOT_AUTHORIZED/);
  assert.equal(flow.calls.compose.length, 2, 'uma única recomposição');
  flow = composedFlow({ compositions: [reply('Custa R$ 99,00.')], semanticReports: [okReport] });
  await assert.rejects(flow.run, /AUDIT_AMOUNT_NOT_AUTHORIZED/);
  assert.equal(flow.calls.compose.length, 1, 'falha factual não é recomposta');
});

test('composição: abertura repetida recompõe sem abertura; se só ela restar, entrega com ressalva; com outra falha, contingência', async () => {
  let flow = composedFlow({ compositions: [reply('Oie! Segue.'), reply('Segue.')], semanticReports: [openingReport, okReport] });
  let result = await flow.run();
  assert.equal(flow.calls.compose.length, 2);
  assert.equal(flow.calls.compose[1].kind, 'opening');
  assert.equal(result.audit.status, 'approved');
  assert.equal(result.composed.value.reply, 'Segue.');
  flow = composedFlow({ compositions: [reply('Oie! Segue.'), reply('Oie! Segue.')], semanticReports: [openingReport, openingReport] });
  result = await flow.run();
  assert.equal(result.audit.status, 'approved', 'falha cosmética isolada não vira contingência');
  assert.deepEqual(result.audit.semantic.tolerated_failures, ['AUDIT_REPEATED_OPENING']);
  assert.deepEqual(result.audit.semantic.failures, []);
  assert.equal(flow.calls.compose.length, 2, 'uma única reescrita');
  flow = composedFlow({ compositions: [reply('Oie!'), reply('Oie!')], semanticReports: [openingReport, { status: 'rejected', failures: ['AUDIT_REPEATED_OPENING', 'AUDIT_UNSUPPORTED_ASSERTION:reservation'], assertions: 1 }] });
  await assert.rejects(flow.run, /AUDIT_UNSUPPORTED_ASSERTION:reservation/);
  flow = composedFlow({ compositions: [reply('Segue.')], semanticReports: [{ status: 'rejected', failures: ['AUDIT_UNSUPPORTED_ASSERTION:price'], assertions: 1 }] });
  await assert.rejects(flow.run, /AUDIT_UNSUPPORTED_ASSERTION:price/);
  assert.equal(flow.calls.compose.length, 2, "afirmação sem sustentação recompõe uma vez (IA-05)");
});

// IA-05: afirmação sem sustentação recompõe UMA vez em vez de ir direto para a equipe; a candidata rejeitada é preservada.
test('composição: afirmação sem sustentação recompõe uma vez; segunda reprovação preserva as candidatas rejeitadas', async () => {
  const unsupported = { status: 'rejected', failures: ['AUDIT_UNSUPPORTED_ASSERTION:conditions'], assertions: 1 };
  let flow = composedFlow({ compositions: [reply('Todas as meninas atendem.'), reply('Atendemos com a equipe do salão.')], semanticReports: [unsupported, okReport] });
  const result = await flow.run();
  assert.equal(result.audit.status, 'approved');
  assert.equal(flow.calls.compose.length, 2);
  assert.ok(flow.calls.compose[1].failures.includes('AUDIT_UNSUPPORTED_ASSERTION:conditions'));
  assert.equal(result.composed.value.reply, 'Atendemos com a equipe do salão.');
  flow = composedFlow({ compositions: [reply('Texto A.'), reply('Texto B.')], semanticReports: [unsupported, unsupported] });
  await assert.rejects(flow.run, error => {
    assert.match(error.message, /SERVICES_AUDIT_REJECTED:AUDIT_UNSUPPORTED_ASSERTION:conditions/);
    assert.deepEqual(error.rejected_candidates.map(item => item.reply), ['Texto A.', 'Texto B.']);
    return true;
  });
  assert.equal(flow.calls.compose.length, 2, 'uma única recomposição');
});

// IA-04: o auditor aprovou a abertura repetida ("Oie, maravilhosa" duas vezes na sessão); a comparação técnica não deixa passar.
test('composição: abertura igual à de uma resposta recente da empresa é tratada como repetida mesmo se o auditor aprovar', async () => {
  const flow = composedFlow({ compositions: [reply('Oie, maravilhosa! Tudo certo.'), reply('Tudo certo com o seu horário.')], semanticReports: [okReport] });
  const history = [{ direction: 'outbound', message_text: 'Oie, maravilhosa! Posso ajudar?' }];
  // o harness usa outboundRow fixo: injeta o histórico da sessão no run
  const result = await flow.runWithHistory(history);
  assert.equal(flow.calls.compose.length, 2, 'recompõe sem a abertura');
  assert.equal(result.composed.value.reply, 'Tudo certo com o seu horário.');
});

// Revisão: fato numérico (preço) não tem termos para comparar; afirmação longa sobre o preço não pode ser reprovada por isso.
test('auditoria: fato numérico não reprova afirmação longa sobre o valor (sem falso negativo por sobreposição)', () => {
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], {
    SERVICES_ASSERTION_CATEGORIES: ['price', 'service', 'conversational'], SERVICES_SUPPORT_KINDS: ['fact', 'block', 'none'],
    SERVICES_SUPPORT_RULES: { price: ['fact', 'block'], service: ['fact', 'block'], conversational: ['fact', 'block', 'none'] },
  }).servicesVerifySemanticReport;
  const base = { decision: { facts: [{ fact_id: 'p1', value: '80.00' }], approved_blocks: [] }, execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } },
    proof: null, semantic: { slots: {} }, blocks: [] };
  const report = { covers_entire_reply: true, assertions: [{ category: 'price', support: 'fact', reference: 'p1', quote: '80.00', polarity: 'affirms',
    text: 'A escova progressiva custa R$ 80,00 e dura cerca de duas horas por sessão' }] };
  assert.equal(verify(report, base).status, 'approved');
});
test('compositor e auditor recebem anúncio como contexto e opções reais', async () => {
  let payloads = {}, prompts = {};
  const ad = { title: 'anuncio de terceiro' };
  const decision = { services: [], facts: [], actions: {}, approved_blocks: [], ambiguous_references: [{ kind: 'service', candidates: [{ service_id: 's1', name: 'Serviço A' }] }] };
  const env = { ...COMPOSE_CONSTS, ...AUDIT_CONSTS, inputJson: { semantic_intent: {}, ad_context: ad }, turn: { messages: [] }, buildDateContext: () => ({}), audioHistoryText: row => row.message_text, tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }), servicesGeminiJson: async (_c, name, payload, _schema, rules) => { payloads[name] = payload; prompts[name] = rules; return { value: { assertions: [], covers_entire_reply: true, addresses_customer_requests: true }, model: 'm' }; } };
  const core = loadCore(['servicesComposeReply', 'servicesPreparationBlockKeys', 'servicesHasRecentBusiness', 'conversationForModel', 'servicesSemanticAudit', 'servicesVerifySemanticReport'], env);
  await core.servicesComposeReply({}, decision, { reservation: {} }, [], null, []);
  await core.servicesSemanticAudit({}, { reply: 'Olá', decision, execution: {}, proof: null, semantic: {}, blocks: [] });
  assert.deepEqual(payloads.services_compose_reply.decision.ambiguous_references, decision.ambiguous_references);
  assert.deepEqual(payloads.services_compose_reply.ad_context, ad);
  assert.deepEqual(payloads.services_semantic_audit.ad_context, ad);
  assert.ok(!('ad_context' in payloads.services_semantic_audit.authorities));
  assert.ok(!JSON.stringify(payloads.services_semantic_audit.authorities).includes(ad.title));
  for (const name of ['services_compose_reply', 'services_semantic_audit']) assert.ok(prompts[name].some(line => /ad_context.*(?:não é|nao e).*instru/i.test(line)));
  assert.ok(prompts.services_compose_reply.some(line => /esclarecimento objetivo/.test(line) && /ambiguous_references\.candidates/.test(line) && /sem autoridade/.test(line)));
});

test('preparo preserva ad_context no envelope intermediário', () => {
  const ast = ts.createSourceFile('core.js', coreCode, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const prepare = ast.statements.filter(ts.isFunctionDeclaration).find(n => n.name.text === 'runServicesTurnPrepare').getText(ast);
  const envelope = prepare.slice(prepare.lastIndexOf("contract: 'noria_intermediate_services_turn_v1'"));
  assert.match(envelope, /\bad_context\b/);
});

test('runServicesTurnPrepare inclui orientação de booking_rules somente quando declarado no vocabulário da EXT', async () => {
  const ast = ts.createSourceFile('core.js', coreCode, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const prepareText = ast.statements.filter(ts.isFunctionDeclaration).find(n => n.name.text === 'runServicesTurnPrepare').getText(ast);
  assert.doesNotMatch(prepareText, /servicesSemanticRules/, 'não depende de helper externo fora de runServicesTurnPrepare');

  const captured = [];
  const baseRules = ['regra_base'];
  const core = loadCore(['runServicesTurnPrepare', 'pipelinePrepareGates', 'servicesSemanticSchema'], {
    SERVICES_SEMANTIC_RULES: baseRules,
    normalized: 'oi', turn: { messages: [{ event_id: 'm1', text: 'oi' }], token: 'tok-1' },
    chatId: '5500@s.whatsapp.net', tenantSlug: 'nubia', tenantBusinessRules: {},
    inputJson: { noria_extension: 'nubia', tenant_id: TENANT },
    pipelineIdentity: () => ({ session_id: 's1', tenant_id: TENANT, instance: 'inst', request_id: 'm1:tok-1', turn_token: 'tok-1' }),
    settingsFor: () => ({ ai_enabled: true }),
    pipelineLoopGuardConfig: () => ({ window_minutes: 60 }),
    pipelineLoopGuardTrip: async () => null, transcribeTurnAudio: async () => {}, usageGate: () => ({ allowed: true }),
    loadCatalogContext: async () => ({ matches: [{ external_id: 'svc1', name: 'Serviço' }] }),
    servicesLoadReservations: async () => [], servicesPaymentCommand: () => null,
    buildDateContext: () => ({}), servicesMessageDates: () => ({ received_local_date: '2026-12-04', tomorrow_date: '2026-12-05' }), turnAdContext: () => null,
    pipelineContactRepetition: () => ({ window_minutes: 60 }), pipelineRecentlyIgnoredBusinesses: () => [],
    pipelineWithContactContext: (schema, rules) => ({ schema, rules }),
    pipelineSemanticMessage: item => item,
    pipelineAutomatedContact: () => ({ verdict: null }),
    servicesGeminiJson: async (_c, _l, _p, _s, rules) => { captured.push(rules); return { value: {}, model: 'm', usage: {} }; },
  });
  const makePipe = topics => ({
    contract_version: '2.0', semantic_contract: 'sem_v1',
    semantic_vocabulary: { intents: ['a'], roles: ['b'], topics, dispositions: ['d'], ambiguity_kinds: ['e'], confidence: ['f'] },
  });
  await core.runServicesTurnPrepare({ tenant: { id: TENANT } }, makePipe(['price', 'payment_terms']), [], { raw_payload: {} }, {});
  assert.deepEqual(captured[0], baseRules);
  assert.equal(captured[0].some(line => /booking_rules/.test(line)), false);

  await core.runServicesTurnPrepare({ tenant: { id: TENANT } }, makePipe(['price', 'payment_terms', 'booking_rules']), [], { raw_payload: {} }, {});
  assert.equal(captured[1].some(line => /booking_rules/.test(line)), true);

  // Produção (07/12): "Qual é o preço do bronzeamento?" e "me passa a tabela" precisam ser separados pela interpretação: o menu
  // inteiro só para quem pede a lista ou aceita o menu oferecido. A regra só entra quando a EXT declara os dois tópicos.
  await core.runServicesTurnPrepare({ tenant: { id: TENANT } }, makePipe(['price', 'catalog']), [], { raw_payload: {} }, {});
  const catalogRule = captured[2].find(line => /topico catalog/.test(line));
  assert.ok(catalogRule, 'há regra para o tópico catalog');
  assert.match(catalogRule, /aceitar o envio do menu/);
  assert.match(catalogRule, /topico price/);
  assert.equal(captured[0].some(line => /topico catalog/.test(line)), false, 'sem catalog no vocabulário, sem a regra');
});

test('valor com ponto de milhar é lido inteiro pelas auditorias', () => {
  const { servicesAmountsIn } = loadCore(['servicesAmountsIn'], {});
  assert.deepEqual(servicesAmountsIn('R$ 1.200,00, R$ 1.000 ou R$ 1200,00. O outro sai por R$ 99,90 e a taxa é R$ 10.'),
    ['1200.00', '1000.00', '1200.00', '99.90', '10.00']);
  assert.deepEqual(servicesAmountsIn('Sai por R$ 45.50.'), ['45.50']);
});

// Resumo de preço (EXT Núbia, reason PRICE_OVERVIEW): a redação responde curto, com nome e preço dos serviços autorizados, e oferece o
// menu completo; o auditor aceita a oferta sustentada pelo fato price_overview.full_catalog_available e recusa a oferta sem esse fato.
test('resumo de preço: redação curta com oferta do menu e auditoria da oferta pelo fato que declara o menu disponível', async () => {
  let composeRules = [];
  const core = loadCore(['servicesComposeReply', 'servicesPreparationBlockKeys', 'servicesHasRecentBusiness', 'conversationForModel'], {
    ...COMPOSE_CONSTS, inputJson: { semantic_intent: {} }, turn: { messages: [] }, buildDateContext: () => ({}), audioHistoryText: row => row.message_text,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, _p, _s, rules) => { composeRules = rules; return { value: { reply: 'ok', block_keys: [], claims: [] }, model: 'm' }; } });
  await core.servicesComposeReply({}, { services: [], facts: [], actions: {}, approved_blocks: [], reason_codes: ['PRICE_OVERVIEW'] }, { reservation: {} }, [], null, []);
  const overview = composeRules.find(line => line.includes('PRICE_OVERVIEW'));
  assert.ok(overview, 'há instrução para o resumo de preço');
  assert.match(overview, /price_overview\.full_catalog_available/);
  assert.match(overview, /sem descrever/);

  let auditRules = [];
  const offer = { text: 'Quer que eu te mande o menu completo com as outras opções?', category: 'service', support: 'fact', reference: 'price_overview.full_catalog_available', quote: 'true', polarity: 'affirms' };
  const price = { text: 'O Bronze Clássico sai por R$ 99,99', category: 'price', support: 'fact', reference: 'service.bronze_classico.price', quote: '99.99', polarity: 'affirms' };
  let assertions = [price, offer];
  const { servicesSemanticAudit } = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], { ...AUDIT_CONSTS,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, _p, _s, rules) => { auditRules = rules; return { value: { assertions, covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true }, model: 'm' }; } });
  const facts = [{ fact_id: 'service.bronze_classico.price', value: '99.99' }, { fact_id: 'price_overview.full_catalog_available', value: 'true' }];
  const audit = factList => servicesSemanticAudit({}, { reply: price.text + '. ' + offer.text, decision: { facts: factList, approved_blocks: [] },
    execution: { handoff: { executed: false } }, proof: null, semantic: {}, blocks: [] });
  assert.equal((await audit(facts)).status, 'approved');
  assert.ok(auditRules.some(line => /attached_blocks vazio/.test(line) && /price_overview\.full_catalog_available/.test(line)), 'o auditor sabe qual fato sustenta a oferta');
  assert.deepEqual((await audit(facts.slice(0, 1))).failures, ['AUDIT_SUPPORT_NOT_FOUND:service:fact'], 'sem o fato, a oferta não tem autoridade');
  assertions = [price, { ...offer, support: 'none', reference: '', quote: '' }];
  assert.deepEqual((await audit(facts)).failures, ['AUDIT_UNSUPPORTED_ASSERTION:service']);
});

test('servicesComposeReply instrui incluir blocos autorizados em block_keys e auditoria aprova fatos policy.* e guidance.*', async () => {
  let composeRules = [];
  const env = { ...COMPOSE_CONSTS, ...AUDIT_CONSTS, inputJson: { semantic_intent: {} }, turn: { messages: [] },
    buildDateContext: () => ({}), audioHistoryText: row => row.message_text, tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, _p, _s, rules) => { composeRules = rules; return { value: { reply: 'ok', block_keys: [], claims: [] }, model: 'm' }; } };
  const core = loadCore(['servicesComposeReply', 'servicesPreparationBlockKeys', 'servicesHasRecentBusiness', 'conversationForModel',
    'servicesAudit', 'servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], {
    ...env, SERVICES_CLAIM_KINDS: ['fact', 'slot', 'reservation', 'payment', 'handoff', 'preparation'],
    SERVICES_PREPARATION_PURPOSES: ['preparation', 'what_to_bring', 'general_info'],
  });
  await core.servicesComposeReply({}, { services: [], facts: [], actions: {}, approved_blocks: [{ key: 'catalogo' }] }, { reservation: {} }, [{ key: 'catalogo', text: 'Menu' }], null, []);
  assert.ok(composeRules.some(line => /approved_blocks trouxer blocos autorizados/.test(line) && /block_keys/.test(line)));

  const decision = {
    facts: [
      { fact_id: 'policy.0', value: 'Agendamento com horário marcado e sinal antecipado de 50%.' },
      { fact_id: 'guidance.machine.bring', value: 'Toalha escura; Sabonete; Protetor solar para o rosto' },
    ],
    services: [], approved_blocks: [],
  };
  const execution = { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } };
  const composition = {
    reply: 'O atendimento é com horário marcado mediante sinal antecipado de 50%. Para a máquina, leve toalha escura, sabonete e protetor solar para o rosto.',
    block_keys: [],
    claims: [
      { kind: 'fact', fact_id: 'policy.0', value: 'Agendamento com horário marcado e sinal antecipado de 50%.', date: '', time: '', status: '', block_key: '-' },
      { kind: 'fact', fact_id: 'guidance.machine.bring', value: 'Toalha escura; Sabonete; Protetor solar para o rosto', date: '', time: '', status: '', block_key: '-' },
    ],
  };
  assert.equal(core.servicesAudit({ composition, decision, execution, proof: null, semantic: { slots: {} }, blocks: [] }).status, 'approved');
  const report = {
    covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true,
    assertions: [
      { text: 'O atendimento é com horário marcado mediante sinal antecipado de 50%.', category: 'schedule', support: 'fact', reference: 'policy.0', quote: 'Agendamento com horário marcado e sinal antecipado de 50%.', polarity: 'affirms' },
      { text: 'Para a máquina, leve toalha escura, sabonete e protetor solar para o rosto.', category: 'preparation', support: 'fact', reference: 'guidance.machine.bring', quote: 'Toalha escura; Sabonete; Protetor solar para o rosto', polarity: 'affirms' },
    ],
  };
  assert.equal(core.servicesVerifySemanticReport(report, { decision, execution, proof: null, semantic: { slots: {} }, blocks: [] }).status, 'approved');
});

// Caso real (04/12, Núbia): "Tem como passar a agenda para bronze?" sem serviço definido. A EXT devolveu check_availability com
// reason MISSING_DATA e missing [service, date], mas nenhuma instrução dizia ao compositor para pedir esses dados: a IA só mandou
// o menu, a auditoria apontou o pedido de agenda como não atendido e o turno caiu na contingência.
test('servicesComposeReply instrui pedir os dados de check_availability.missing para consultar a agenda', async () => {
  let composeRules = [];
  const core = loadCore(['servicesComposeReply', 'servicesPreparationBlockKeys', 'servicesHasRecentBusiness', 'conversationForModel'], {
    ...COMPOSE_CONSTS, inputJson: { semantic_intent: {} }, turn: { messages: [] }, buildDateContext: () => ({}), audioHistoryText: row => row.message_text,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }), SERVICES_CLAIM_KINDS: ['fact', 'slot', 'reservation', 'payment', 'handoff', 'preparation'],
    SERVICES_PREPARATION_PURPOSES: ['preparation', 'what_to_bring', 'general_info'],
    servicesGeminiJson: async (_c, _n, _p, _s, rules) => { composeRules = rules; return { value: { reply: 'ok', block_keys: [], claims: [] }, model: 'm' }; },
  });
  const actions = { check_availability: { allowed: false, reason: 'MISSING_DATA', missing: ['service', 'date'], params: null } };
  await core.servicesComposeReply({}, { services: [], facts: [], actions, approved_blocks: [] }, { reservation: {} }, [], null, []);
  const line = composeRules.find(text => /check_availability\.missing/.test(text));
  assert.ok(line, 'falta instrução para os dados que faltam na consulta de agenda');
  assert.match(line, /MISSING_DATA/);
  assert.match(line, /agenda|horarios|horários/);

  // O auditor precisa saber quais dados a EXT exige: pedir esses dados é o próximo passo do pedido de agenda, não pedido descoberto.
  let auditPayload = null; let auditRules = [];
  const { servicesSemanticAudit } = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport'], { ...AUDIT_CONSTS,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, payload, _s, instructions) => { auditPayload = payload; auditRules = instructions;
      return { value: { assertions: [], covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true }, model: 'm' }; } });
  await servicesSemanticAudit({}, { reply: 'r', decision: { facts: [], approved_blocks: [], actions }, execution: { handoff: { executed: false } }, proof: null, semantic: {}, blocks: [] });
  assert.deepEqual([...auditPayload.decision_context.availability_missing], ['service', 'date']);
  assert.ok(auditRules.some(text => /availability_missing/.test(text) && /agenda|horários/.test(text)), 'auditor sem regra para os dados faltantes da agenda');
  // Sem MISSING_DATA, a lista vai vazia.
  await servicesSemanticAudit({}, { reply: 'r', decision: { facts: [], approved_blocks: [], actions: { check_availability: { allowed: true, reason: 'AUTHORIZED', missing: [] } } }, execution: { handoff: { executed: false } }, proof: null, semantic: {}, blocks: [] });
  assert.deepEqual([...auditPayload.decision_context.availability_missing], []);
});

// Caso real (04/12, Núbia): "a agenda de dezembro pro Natal já está aberta?". Com MISSING_DATA [service, date], a IA respondeu
// "a agenda para o final do ano ainda está sendo ajustada pela equipe, mas logo teremos novidades" e o auditor classificou como
// conversational (a regra de ausência de informação citava "a equipe vai confirmar") e como pedido atendido.
test('auditor trata estado da agenda e promessa de novidade como afirmação e exige os dados faltantes para cobrir o pedido de agenda', async () => {
  let auditRules = [];
  const { servicesSemanticAudit } = loadCore(['servicesSemanticAudit', 'servicesVerifySemanticReport'], { ...AUDIT_CONSTS,
    tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, _payload, _s, instructions) => { auditRules = instructions;
      return { value: { assertions: [], covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true }, model: 'm' }; } });
  const actions = { check_availability: { allowed: false, reason: 'MISSING_DATA', missing: ['service', 'date'], params: null } };
  await servicesSemanticAudit({}, { reply: 'r', decision: { facts: [], approved_blocks: [], actions }, execution: { handoff: { executed: false } }, proof: null, semantic: {}, blocks: [] });
  const absence = auditRules.find(text => /ausência de informação/.test(text));
  assert.ok(absence, 'regra de ausência de informação não encontrada');
  assert.match(absence, /estado da agenda/, 'estado da agenda (aberta, fechada, em ajuste) precisa ser afirmação de schedule');
  assert.match(absence, /novidade|retorno/, 'promessa de novidade ou retorno sem encaminhamento executado precisa ser afirmação');
  const coverage = auditRules.find(text => /availability_missing/.test(text));
  assert.match(coverage, /addresses_customer_requests[^.]*false/, 'sem pedir os dados faltantes nem encaminhamento, o pedido de agenda fica descoberto');
});

test('auditoria semântica aceita fato booleano com quote exato e continua rejeitando fato textual sem termos em comum; compositor preserva block_keys na revision', async () => {
  const verify = loadCore(['servicesVerifySemanticReport', 'servicesAssertionSharesAuthorityTerms'], {
    SERVICES_ASSERTION_CATEGORIES: ['schedule', 'conditions', 'conversational'],
    SERVICES_SUPPORT_KINDS: ['fact', 'block', 'none'],
    SERVICES_SUPPORT_RULES: { schedule: ['fact', 'block'], conditions: ['fact', 'block'], conversational: ['fact', 'block', 'none'] },
  }).servicesVerifySemanticReport;
  const base = {
    decision: {
      facts: [
        { fact_id: 'booking.fee.after_17h.applies', value: 'true' },
        { fact_id: 'policy.0', value: 'Tolerância de atraso de 5 minutos.' },
      ],
      approved_blocks: [],
    },
    execution: { reservation: { status: 'not_attempted' }, payment_forward: { status: 'not_attempted' }, handoff: { executed: false } },
    proof: null, semantic: { slots: {} }, blocks: [],
  };
  const boolOk = {
    covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true,
    assertions: [{ text: 'Existe acréscimo aplicável após o horário especial informado.', category: 'conditions', support: 'fact', reference: 'booking.fee.after_17h.applies', quote: 'true', polarity: 'affirms' }],
  };
  assert.equal(verify(boolOk, base).status, 'approved');
  const mismatch = {
    covers_entire_reply: true, opening_repeated: false, addresses_customer_requests: true,
    assertions: [{ text: 'Aceitamos pagamento parcelado em doze vezes sem juros no boleto.', category: 'conditions', support: 'fact', reference: 'policy.0', quote: 'Tolerância de atraso de 5 minutos.', polarity: 'affirms' }],
  };
  assert.ok(verify(mismatch, base).failures.includes('AUDIT_ASSERTION_NOT_GROUNDED:conditions'));

  let composeRules = [];
  const env = {
    ...COMPOSE_CONSTS, ...AUDIT_CONSTS, inputJson: { semantic_intent: {} }, turn: { messages: [] },
    buildDateContext: () => ({}), audioHistoryText: row => row.message_text, tenantBusinessHoursStatus: () => ({ configured: false, is_open: false }),
    servicesGeminiJson: async (_c, _n, _p, _s, rules) => { composeRules = rules; return { value: { reply: 'ok', block_keys: [], claims: [] }, model: 'm' }; },
  };
  const core = loadCore(['servicesComposeReply', 'servicesPreparationBlockKeys', 'servicesHasRecentBusiness', 'conversationForModel'], env);
  await core.servicesComposeReply({}, { services: [], facts: [], actions: {}, approved_blocks: [] }, { reservation: {} }, [], null, []);
  assert.ok(composeRules.some(line => /guidance\.\* ou policy\.\*/.test(line) && /claims \(kind fact\)/.test(line)));
  assert.ok(composeRules.some(line => /preserve em block_keys os blocos autorizados/.test(line) && /uncovered_request/.test(line)));
});
