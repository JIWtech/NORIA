const assert = require('node:assert/strict');
const { test } = require('node:test');
const { wrapSalonEngine, createSalonHelpers } = require('./conversation_adapter.cjs');
const { TENANT_PROFILES } = require('./tenant_profiles.cjs');

const tenant = '76aff8a0-0466-42b9-a80d-db186ff3d8bd';
const chat = '5511000000000@s.whatsapp.net';
const name = 'João Victor Santos';
const handoff = ' [HUMANO_SOLICITADO]';
const tpl = {
  processing: 'Tive um problema técnico aqui. A equipe continua seu atendimento.',
  review: 'A equipe vai conferir esse ponto com você.',
  fullName: 'Qual é o seu nome completo, por favor?',
  nameConfirm: 'Posso registrar no nome {nome}?',
  conflict: 'Você já tem {servicos} na {data}, às {hora}. A equipe confere com você.',
};
const priceFallback = 'A equipe pode confirmar o valor certinho para você.';
const tag = '[ACAO: CRIAR_AGENDAMENTO|nome=' + name + '|servico=Corte|data=2099-09-29|hora=10:00|status=pending_confirmation]';
const repairText = 'Qual horário você prefere para o corte?';
const priceQuestion = { currentText: 'Quanto custa o corte?', priceRequestQuote: 'Quanto custa o corte?' };
const core = [
  'const NORIA_NODE_PHASE = $json.noria_engine_phase;',
  'const helpers = this.helpers;',
  'for (const options of $json.calls) await helpers.httpRequest(options);',
  'const response = await helpers.httpRequest($json.modelRequest);',
  // followUp: o seguimento que o motor juntaria ao recibo de um pedido gravado (null quando o adaptador não oferece a leitura).
  "return { response, diagnostics: helpers.salonAdapterDiagnostics(), followUp: typeof helpers.salonCreationFollowUp === 'function' ? helpers.salonCreationFollowUp() : null };",
].join('\n');

const base = 'https://db.test';
const eventUrl = base + '/rest/v1/channel_events?select=*&tenant_slug=eq.ic_salon&channel_type=eq.whatsapp'
  + '&external_conversation_id=eq.' + encodeURIComponent(chat) + '&created_at=gt.2026-11-10T00%3A00%3A00Z&limit=50';
const input = {
  tenant_id: tenant, tenant_slug: 'ic_salon', instance: 'ic_saloon', remoteJid: chat, noria_engine_phase: 'single',
  calls: [
    { method: 'GET', url: base + '/rest/v1/tenant_settings?select=*&tenant_id=eq.' + tenant },
    { method: 'GET', url: eventUrl },
  ],
  modelRequest: {
    method: 'POST', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
    body: {
      system_instruction: { parts: [{ text: 'AGENDAMENTOS CONHECIDOS PELO SISTEMA\nREGRAS OPERACIONAIS CURTAS' }] },
      contents: [{ role: 'user', parts: [{ text: 'Quero marcar corte para mim.' }] }],
    },
  },
};
const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
const execute = AsyncFn('$json', '$env', wrapSalonEngine(core, TENANT_PROFILES.ic_salon));
// Variante com o orçamento diário do motor (geminiRateRpc / geminiTenantBudget), como no script publicado.
// O motor roda numa função interna: só enxerga o adaptador por helpers e registra a reserva por setGeminiExtraReservation.
const budgetCore = core.replace('const helpers = this.helpers;', [
  'const helpers = this.helpers;',
  "const geminiTenantBudget = { tenant_id: '" + tenant + "', daily_limit: 100 };",
  "async function geminiRateRpc(name, body) { return helpers.httpRequest({ method: 'POST', url: 'https://db.test/rest/v1/rpc/' + name, body }); }",
  "function geminiControlError(reason) { const error = new Error('GEMINI_' + reason); error.reason = reason; return error; }",
  'async function reserveGeminiExtraCall(model, estimatedTokens) {',
  "  const result = await geminiRateRpc('magia_gemini_reserve', { p_tenant_id: geminiTenantBudget.tenant_id, p_daily_limit: geminiTenantBudget.daily_limit,",
  "    p_model: model, p_lease_id: 'ic_salon_extra:' + Date.now() + ':' + Math.random(), p_estimated_tokens: estimatedTokens });",
  '  if (!result || result.allowed !== true) throw geminiControlError(result && result.reason);',
  '}',
  'helpers.setGeminiExtraReservation(reserveGeminiExtraCall);',
].join('\n'));
const executeWithBudget = AsyncFn('$json', '$env', wrapSalonEngine(budgetCore, TENANT_PROFILES.ic_salon));
// Mesmo escopo do I&C Salon com atendimento no feminino (addressing do perfil, como na Arte Bronze).
const executeFeminine = AsyncFn('$json', '$env', wrapSalonEngine(core, { ...TENANT_PROFILES.ic_salon, addressing: 'feminine' }));
const reply = (text, finishReason = 'STOP') => ({ candidates: [{ finishReason, content: { parts: [{ text }] } }] });
const okVerdict = { allowed: true, evidence_id: '', existing_acknowledged: true, deposit_acknowledged: true, remove_suffix: '', remove_prefix: '',
  claims_registration: false, claims_availability: false, price_unrequested: false,
  wrong_contact_name: false, recipient_assumed: false, claims_cancellation: false, shares_payment_or_contact: false, style_violation: false, name_implausible: false, fact_mismatch: false, closed_day: false, skipped_registration: false, wants_service_list: false, slot_stated: true, stated_time: '10:00',
  defers_to_team: false, handoff_notice_clear: true };
// Geração que não rende texto utilizável: o Gemini falhou e o adaptador cai no template técnico do Supabase.
const noGeneration = [{ text: '', finishReason: 'MAX_TOKENS' }];
const withEvidence = { ...okVerdict, evidence_id: 'event-old' };
// O revisor simulado declara, pelo significado, se o rascunho afirma que o pedido foi anotado, registrado ou reservado.
// Sem rascunho (revisão da ação de registro) o campo é sempre falso. Os textos abaixo são só a simulação dessa leitura do Gemini.
const claimingTexts = ['Já anotei', 'Já anotei seu pedido.', 'Pedido anotado, tudo certo, já anotei.', 'Combinado, deixei tudo certo para você.'];
const claimAware = body => ({ ...okVerdict, claims_registration: claimingTexts.includes(body.draft) });
// O revisor simulado também declara, pelo significado, se o rascunho afirma ou sugere horário livre (a IA não vê a agenda).
const availabilityTexts = ['Temos horários disponíveis para hoje!', 'Para essa parte do dia temos horários à tarde, 13:30, 14:30?', 'Tenho vaga amanhã cedo.'];
const availabilityAware = body => ({ ...okVerdict, claims_availability: availabilityTexts.includes(body.draft) });
// 2099-09-29 10:00 em São Paulo (UTC-3) é o mesmo horário da tag; a outra reserva é futura e em horário distinto.
const sameSlot = { id: 'apt-same', status: 'confirmed', title: 'Corte - Maria', contact_name: 'Maria', starts_at: '2099-09-29T13:00:00Z',
  created_at: '2026-11-01T10:00:00Z', metadata: { services: ['Corte'] } };
const otherSlot = { ...sameSlot, id: 'apt-other', starts_at: '2099-09-30T17:30:00Z' };
const past = (id, status, startsAt, extra = {}) => ({ id, status, title: 'Corte - Maria', contact_name: 'Maria', starts_at: startsAt,
  created_at: startsAt, metadata: { services: ['Corte'] }, ...extra });

async function run({ draft = tag, evidence = true, verdict = withEvidence, priceReport, currentText, scope = input,
  priceRequestQuote = '', finishReason = 'STOP', repairs = [repairText], appointments = [], appointmentsFail = false, settings, catalogPrice, auditFail, withBudget = false, budgetAllowed = true, nameInContents = false, onRequest, feminine = false, leftover = [], quick = { claims_registration: false, defers_to_team: false } } = {}) {
  const quickChecks = [];
  const rpcCalls = [];
  const requests = [];
  const reviews = [];
  const generations = [];
  const audits = [];
  const leftoverChecks = [];
  let repairIndex = 0;
  if (currentText) {
    scope = structuredClone(scope);
    scope.modelRequest.body.contents[0].parts[0].text = currentText;
  }
  const config = settings || { appointment_request: {
    processing_error_template: tpl.processing, review_handoff_template: tpl.review, full_name_template: tpl.fullName,
    name_confirmation_template: tpl.nameConfirm, conflict_existing_appointment_template: tpl.conflict,
  }, price_rejection_template: priceFallback };
  const output = await (feminine ? executeFeminine : withBudget ? executeWithBudget : execute).call({ helpers: { async httpRequest(options) {
    const url = new URL(options.url);
    requests.push(options);
    if (onRequest) onRequest(options);
    if (url.pathname.includes('/rpc/')) {
      rpcCalls.push({ name: url.pathname.split('/').at(-1), body: options.body });
      return budgetAllowed ? { allowed: true, reason: 'ok' } : { allowed: false, reason: 'tenant_daily_limit_exceeded' };
    }
    if (url.pathname.endsWith('tenant_settings')) return [{ settings: config }];
    if (url.pathname.endsWith('channel_events')) {
      if (url.searchParams.get('limit') === '50') return [];
      // Fronteira do atendimento: mesmo tenant, conversa e janela do histórico do CORE, somente falas do contato.
      assert.equal(url.searchParams.get('limit'), '250');
      assert.equal(url.searchParams.get('tenant_id'), 'eq.' + tenant);
      assert.equal(url.searchParams.get('tenant_slug'), 'eq.ic_salon');
      assert.equal(url.searchParams.get('external_conversation_id'), 'eq.' + chat);
      assert.equal(url.searchParams.get('created_at'), 'gt.2026-11-10T00:00:00Z');
      assert.equal(url.searchParams.get('direction'), 'eq.inbound');
      assert.equal(url.searchParams.get('sender_type'), 'eq.contact');
      return evidence ? [{ id: 'event-old', message_text: name }] : [];
    }
    if (url.pathname.endsWith('appointments')) {
      assert.equal(url.searchParams.get('tenant_id'), 'eq.' + tenant);
      assert.equal(url.searchParams.get('channel_type'), 'eq.whatsapp');
      assert.equal(url.searchParams.get('external_conversation_id'), 'in.("' + chat + '","5511000000000")');
      assert.match(url.searchParams.get('or'), /^\(and\(status\.in\.\(confirmed,pending_confirmation,scheduled,reserved,pending_payment,payment_requested,payment_reported,aguardando_verificacao\),starts_at\.gte\..+\),status\.in\.\(no_show,cancelled,completed,done\)\)$/);
      
      if (appointmentsFail) throw Error('appointments down');
      return appointments;
    }
    if (url.pathname.endsWith('tenant_service_catalog')) {
      assert.equal(url.searchParams.get('tenant_id'), 'eq.' + tenant);
      assert.equal(url.searchParams.get('active'), 'eq.true');
      assert.equal(url.searchParams.get('limit'), '251');
      return [{ tenant_id: tenant, active: true, external_id: 'corte', name: 'Corte', price: catalogPrice ?? 140, metadata: { price_type: 'fixed' } }];
    }
    const system = options.body.system_instruction.parts[0].text;
    if (system.startsWith('Você é um auditor de mensagens')) {
      const message = JSON.parse(options.body.contents[0].parts[0].text).message;
      audits.push(message);
      // Falhas do auditor de preço: exceção (429, timeout), resposta truncada ou JSON inválido.
      if (auditFail === 'http429') throw Object.assign(Error('Too Many Requests'), { httpCode: '429' });
      if (auditFail === 'timeout') throw Error('The service timed out');
      if (auditFail === 'truncated') return reply('{"complete":', 'MAX_TOKENS');
      if (auditFail === 'invalid_json') return reply('isto não é JSON');
      const segments = typeof priceReport === 'function' ? priceReport(message) : priceReport;
      return reply(JSON.stringify({ complete: true, segments: segments || [{ kind: 'non_price', text: message }],
        price_requested: Boolean(priceRequestQuote), price_request_quote: priceRequestQuote }));
    }
    if (system.startsWith('Valide a resposta do salão')) {
      const body = JSON.parse(options.body.contents[0].parts[0].text);
      reviews.push(body);
      if (verdict === null) return reply('isto não é JSON');
      return reply(JSON.stringify(typeof verdict === 'function' ? verdict(body) : verdict));
    }
    // Pergunta do registro: o que a mensagem atual pede que o pedido registrado não cobre.
    if (system.startsWith('Você confere o que um pedido de agendamento registrado deixou de fora')) {
      const body = JSON.parse(options.body.contents[0].parts[0].text);
      leftoverChecks.push(body);
      if (leftover === 'fail') throw Error('The service timed out');
      if (leftover === 'invalid') return reply('isto não é JSON');
      if (leftover === 'truncated') return reply('{"pending', 'MAX_TOKENS');
      return reply(JSON.stringify({ pending_quotes: typeof leftover === 'function' ? leftover(body) : leftover }));
    }
    // Checagem rápida de texto que sai sem o revisor (seguimento e correções): afirma registro? deixa algo para a equipe?
    if (system.startsWith('Você confere uma mensagem que um salão vai enviar')) {
      const body = JSON.parse(options.body.contents[0].parts[0].text);
      quickChecks.push(body);
      if (quick === 'fail') throw Error('The service timed out');
      return reply(JSON.stringify(typeof quick === 'function' ? quick(body) : quick));
    }
    // Geração: 2 partes é o rascunho (instrução + nomes do atendimento); 3 ou mais é o reparo.
    generations.push(options.body.system_instruction.parts);
    if (!nameInContents) assert.equal(JSON.stringify(options.body.contents).includes(name), false);
    if (options.body.system_instruction.parts.length === 2) {
      assert.equal(options.body.system_instruction.parts[1].text.includes(name), evidence);
      return reply(typeof draft === 'function' ? draft(options.body.system_instruction.parts) : draft, finishReason);
    }
    const next = typeof repairs === 'function' ? repairs(options.body.system_instruction.parts)
      : repairs[Math.min(repairIndex++, repairs.length - 1)];
    return typeof next === 'string' ? reply(next) : reply(next.text, next.finishReason);
  } } }, scope, { SUPABASE_URL: base });
  return { text: output.response.candidates[0].content.parts[0].text, diagnostics: output.diagnostics, followUp: output.followUp,
    requests, reviews, generations, audits, rpcCalls, leftoverChecks, quickChecks };
}

test('ação de registro só é liberada com evidência do cliente e sem pendências; o texto final é só a tag', async () => {
  const allowed = await run({ draft: 'Já anotei seu pedido! ' + tag });
  assert.equal(allowed.text, tag);
  assert.equal(allowed.diagnostics.adapter_outcome, 'creation_allowed');
  assert.deepEqual(allowed.diagnostics.adapter_trail, []);
  assert.equal(allowed.reviews.length, 1);
  assert.deepEqual(allowed.reviews[0].booking, {
    name, service: 'Corte', date: '2099-09-29', local_date: allowed.reviews[0].booking.local_date,
    name_source: 'fala_do_cliente', existing_appointments: [], deposit_required: false,
  });
  // O revisor recebe id curto para copiar (Gemini real 06/12: id longo copiado errado derrubava o registro aprovado).
  assert.deepEqual(allowed.reviews[0].name_evidence, [{ id: 'n1', text: name }]);
  const shortId = await run({ verdict: body => body.booking ? { ...okVerdict, evidence_id: 'n1' } : okVerdict });
  assert.equal(shortId.text, tag);
  assert.equal(shortId.diagnostics.adapter_outcome, 'creation_allowed');
  for (const evidenceId of ['', 'n2']) {
    const missing = await run({ verdict: body => body.booking ? { ...okVerdict, evidence_id: evidenceId } : okVerdict });
    assert.deepEqual(missing.diagnostics.adapter_trail, ['evidence_mismatch']);
  }
  // A leitura de reservas e a de nomes usam sempre o escopo do tenant e da conversa (asserções no mock).
  assert.ok(allowed.requests.some(item => item.url.includes('/rest/v1/appointments?')));

  // Evidência inventada ou revisão que nega: nada é gravado; o reparo responde sem tag.
  const invented = await run({ verdict: body => body.booking ? { ...okVerdict, evidence_id: 'invented' } : okVerdict });
  assert.equal(invented.text, repairText);
  assert.equal(invented.diagnostics.adapter_outcome, 'repaired');
  assert.deepEqual(invented.diagnostics.adapter_trail, ['evidence_mismatch']);
  const rejected = await run({ verdict: body => body.booking ? { ...okVerdict, allowed: false } : okVerdict });
  assert.equal(rejected.text, repairText);
  assert.deepEqual(rejected.diagnostics.adapter_trail, ['review_rejected']);
  assert.match(rejected.generations.at(-1).at(-1).text, /^Nenhum pedido foi gravado neste turno\./);
  // Só o nome completo na mensagem atual, sem dia e hora ditos pela pessoa: o atalho do nome não registra horário inventado.
  for (const currentText of [undefined, name]) {
    const unstated = await run({ currentText, nameInContents: Boolean(currentText), verdict: body => body.booking ? { ...withEvidence, slot_stated: false } : okVerdict });
    assert.equal(unstated.text, repairText);
    assert.equal(unstated.diagnostics.adapter_outcome, 'repaired');
    assert.deepEqual(unstated.diagnostics.adapter_trail, ['slot_unstated']);
    assert.match(JSON.stringify(unstated.generations.at(-1)), /não disse nem aceitou o dia e o horário/);
  }
  // Nome já dito pela pessoa (evidência literal): a reescrita não pode pedir o nome de novo.
  const repairOrder = JSON.stringify(rejected.generations.at(-1));
  assert.match(repairOrder, /não peça o nome de novo/);
  assert.ok(repairOrder.includes('no nome ' + name));

  // Reprovação de conteúdo em todos os reparos: texto de revisão da equipe com transferência, nunca a tag.
  const noRepair = await run({ verdict: { ...okVerdict, allowed: false, evidence_id: 'invented' }, repairs: ['Já anotei seu pedido.'] });
  assert.equal(noRepair.text, tpl.review + handoff);
  assert.equal(noRepair.diagnostics.adapter_outcome, 'review_handoff');
  assert.equal(noRepair.text.includes('ACAO'), false);

  // Revisão indisponível (JSON inválido) e reparos truncados: falha técnica, mensagem de processamento com transferência.
  const unavailable = await run({ verdict: null, repairs: [{ text: 'x', finishReason: 'MAX_TOKENS' }] });
  assert.equal(unavailable.text, tpl.processing + handoff);
  assert.equal(unavailable.diagnostics.adapter_outcome, 'processing_error');
  assert.deepEqual(unavailable.diagnostics.adapter_trail, ['review_unavailable', 'repair_finish', 'repair_finish']);
});

// Gemini real 21/12 (Arte Bronze, "Isabela, quero a 360 na terça às 10h"): o revisor aprovava o primeiro nome, a tag seguia ao motor, o
// motor recusava (falta sobrenome) e as reescritas devolviam a tag de novo: 9 a 18 chamadas por turno e nenhuma resposta. Nome de
// uma palavra só é pedido de sobrenome no adaptador, que escreve a pergunta (mesmo caminho do nome não comprovado).
test('nome com uma palavra só pede o sobrenome no adaptador, sem repassar a tag ao motor', async () => {
  const askSurname = 'Anotei a Isabela, falta só o sobrenome para eu registrar. Qual é?';
  const single = await run({ draft: tag.replace(name, 'Isabela'), currentText: 'Isabela, quero corte dia 29 às 10', nameInContents: true, repairs: [askSurname] });
  assert.equal(single.text, askSurname);
  assert.equal(single.diagnostics.adapter_outcome, 'name_requested');
  assert.deepEqual(single.diagnostics.adapter_trail, ['name_incomplete']);
  assert.equal(single.text.includes('ACAO'), false);
  assert.equal(single.reviews.length, 1, 'só a revisão da pergunta, sem a revisão do registro nem a checagem de pendências');
  assert.equal(single.leftoverChecks.length, 0);
  // Nome com sobrenome segue o caminho normal (coberto pelos testes de creation_allowed acima).
});

test('sem evidência do nome em fala do cliente o Gemini pede o nome completo; o template do Supabase é só fallback técnico', async () => {
  const askSurname = 'Anotei o João, falta só o sobrenome para eu registrar. Qual é?';
  const result = await run({ evidence: false, repairs: [askSurname] });
  assert.equal(result.text, askSurname);
  assert.equal(result.diagnostics.adapter_outcome, 'name_requested');
  assert.equal(result.diagnostics.adapter_message_source, 'gemini');
  assert.deepEqual(result.diagnostics.adapter_trail, ['name_unproven']);
  assert.equal(result.reviews.length, 1, 'o texto escrito pelo Gemini passa pelo mesmo revisor do reparo');
  assert.equal(result.generations.length, 2);
  // A intenção vai ao Gemini com o nome já dito (dado, não frase pronta) e nunca pede registro nem horário livre.
  const intent = result.generations.at(-1).at(-1).text;
  assert.match(intent, /nome completo/);
  assert.ok(intent.includes(JSON.stringify(name)), 'o nome já informado vai como dado para o Gemini reconhecer');
  assert.equal(intent.includes(tpl.fullName), false);
  // Gemini indisponível, truncado ou reprovado: aí sim vale o template técnico, sem transferência.
  for (const repairs of [noGeneration, [reply(askSurname).candidates[0].content.parts[0].text]]) {
    const technical = await run({ evidence: false, repairs, verdict: repairs === noGeneration ? okVerdict : { ...okVerdict, allowed: false } });
    assert.equal(technical.text, tpl.fullName);
    assert.equal(technical.diagnostics.adapter_outcome, 'name_requested');
    assert.equal(technical.diagnostics.adapter_message_source, 'template_fallback');
  }
  // Tag sem nome: mesmo caminho, outro código.
  const missing = await run({ evidence: false, draft: tag.replace('nome=' + name + '|', ''), repairs: [askSurname] });
  assert.equal(missing.text, askSurname);
  assert.deepEqual(missing.diagnostics.adapter_trail, ['name_missing']);
  // Sem serviço, dia e hora prontos, o pedido do nome vira reparo com orientação para perguntar o dado que falta.
  const incomplete = await run({ evidence: false, draft: '[ACAO: CRIAR_AGENDAMENTO|nome=' + name + '|data=2099-09-29]' });
  assert.equal(incomplete.text, repairText);
  assert.deepEqual(incomplete.diagnostics.adapter_trail, ['name_unproven']);
  // Template configurado inválido (marcador sem reserva) cai no padrão do código.
  const defaults = await run({ evidence: false, repairs: noGeneration, settings: { appointment_request: { full_name_template: '{nome}' }, price_rejection_template: priceFallback } });
  assert.equal(defaults.text, 'Para eu anotar certinho, qual é o seu nome completo?');
});

test('afirmação de registro sem ação, resposta truncada e transferência vazia viram reparo ou revisão da equipe', async () => {
  const claim = await run({ draft: 'Já anotei seu pedido.', verdict: claimAware });
  assert.equal(claim.text, repairText);
  assert.equal(claim.diagnostics.adapter_outcome, 'repaired');
  assert.deepEqual(claim.diagnostics.adapter_trail, ['claims_booking']);
  assert.equal(claim.reviews.length, 2, 'revisão do rascunho e do reparo; a afirmação de registro vem do campo, não de regex');
  assert.match(claim.generations.at(-1).at(-1).text, /^Nenhum pedido foi gravado neste turno\./);

  const stubborn = await run({ draft: 'Já anotei seu pedido.', verdict: claimAware, repairs: ['Pedido anotado, tudo certo, já anotei.'] });
  assert.equal(stubborn.text, tpl.review + handoff);
  assert.equal(stubborn.diagnostics.adapter_outcome, 'review_handoff');
  assert.deepEqual(stubborn.diagnostics.adapter_trail, ['claims_booking', 'repair_claim', 'repair_claim']);
  assert.match(stubborn.generations.at(-1).at(-1).text, /A tentativa anterior não pôde ser usada/);

  // Revisor nega a resposta informativa: o reparo também é negado, então vai à equipe.
  const denied = await run({ draft: 'Tudo pronto com a sua marcação.', verdict: { ...okVerdict, allowed: false } });
  assert.equal(denied.text, tpl.review + handoff);
  assert.deepEqual(denied.diagnostics.adapter_trail, ['review_rejected', 'repair_review_rejected', 'repair_review_rejected']);

  // MAX_TOKENS: com reparo utilizável vira reparo; sem ele, é falha técnica.
  const truncated = await run({ draft: 'Já anotei', finishReason: 'MAX_TOKENS' });
  assert.equal(truncated.text, repairText);
  assert.deepEqual(truncated.diagnostics.adapter_trail, ['finish_reason']);
  const broken = await run({ draft: 'Já anotei', finishReason: 'MAX_TOKENS', repairs: [{ text: 'Já anotei', finishReason: 'MAX_TOKENS' }] });
  assert.equal(broken.text, tpl.processing + handoff);
  assert.equal(broken.diagnostics.adapter_outcome, 'processing_error');

  // Padrões do código quando o tenant não configura os textos.
  const defaults = await run({ draft: 'Já anotei', finishReason: 'MAX_TOKENS', settings: { price_rejection_template: priceFallback },
    repairs: [{ text: '', finishReason: 'STOP' }] });
  assert.equal(defaults.text, 'Não consegui concluir isso por aqui agora. Vou pedir para a equipe conferir e continuar seu atendimento.' + handoff);
  assert.deepEqual(defaults.diagnostics.adapter_trail, ['finish_reason', 'repair_empty', 'repair_empty']);
  const defaultReview = await run({ draft: 'Já anotei seu pedido.', verdict: claimAware, settings: { price_rejection_template: priceFallback }, repairs: ['Já anotei'] });
  assert.equal(defaultReview.text, 'Vou pedir para a equipe conferir esse ponto com você por aqui, tá bem?' + handoff);

  // Transferência sem texto: a reescrita escreve o aviso e a conversa continua indo para a equipe (antes a marcação se perdia).
  const empty = await run({ draft: '[HUMANO_SOLICITADO]' });
  assert.equal(empty.text, repairText + handoff);
  assert.deepEqual(empty.diagnostics.adapter_trail, ['empty_handoff']);
  const unexpected = await run({ draft: 'Pronto. [ACAO: AGENDAMENTO_CONFIRMADO|id=1]' });
  assert.equal(unexpected.text, repairText);
  assert.deepEqual(unexpected.diagnostics.adapter_trail, ['unexpected_tag']);
});

test('afirmação de registro é decisão do revisor (claims_registration): palavra solta não reprova e sinônimo reprova', async () => {
  // Sem as palavras de antes, mas o Gemini diz que a resposta afirma registro: reparo.
  const synonym = await run({ draft: 'Combinado, deixei tudo certo para você.', verdict: claimAware });
  assert.equal(synonym.text, repairText);
  assert.deepEqual(synonym.diagnostics.adapter_trail, ['claims_booking']);
  // Palavra do antigo regex em frase que não afirma registro: o Gemini diz false e a resposta passa.
  const harmless = await run({ draft: 'Anotei sua dúvida e já explico: o corte leva uma hora.', verdict: claimAware });
  assert.equal(harmless.text, 'Anotei sua dúvida e já explico: o corte leva uma hora.');
  assert.equal(harmless.diagnostics.adapter_outcome, 'passed');
  // Falha fechada: campo ausente ou não booleano nunca libera a resposta.
  const { claims_registration: _omitted, ...incomplete } = okVerdict;
  for (const verdict of [incomplete, { ...okVerdict, claims_registration: 'false' }]) {
    const closed = await run({ draft: 'Posso ajudar com mais alguma coisa?', verdict });
    assert.notEqual(closed.text, 'Posso ajudar com mais alguma coisa?');
    assert.equal(closed.diagnostics.adapter_trail[0], 'claims_booking');
  }
  // O esquema do revisor exige os campos novos.
  const reviewer = harmless.requests.find(item => (item.body?.system_instruction?.parts?.[0]?.text || '').startsWith('Valide a resposta do salão'));
  assert.ok(reviewer.body.generationConfig.responseSchema.required.includes('claims_registration'));
  assert.ok(reviewer.body.generationConfig.responseSchema.required.includes('remove_prefix'));
  assert.ok(reviewer.body.generationConfig.responseSchema.required.includes('claims_availability'));
});

test('a IA não vê a agenda: afirmar ou sugerir horário livre é reprovado pelo revisor (claims_availability) e vai a reparo', async () => {
  for (const draft of availabilityTexts) {
    const result = await run({ draft, verdict: availabilityAware });
    assert.equal(result.text, repairText, draft);
    assert.equal(result.diagnostics.adapter_outcome, 'repaired');
    assert.deepEqual(result.diagnostics.adapter_trail, ['claims_availability']);
    assert.equal(result.reviews.length, 2, 'revisão do rascunho e do reparo');
    assert.match(result.generations.at(-1).at(-1).text, /não vê a agenda/);
  }
  // Reparo que insiste em horário livre: nunca vai ao cliente, a equipe assume.
  const stubborn = await run({ draft: availabilityTexts[0], verdict: availabilityAware, repairs: [availabilityTexts[1]] });
  assert.equal(stubborn.text, tpl.review + handoff);
  assert.equal(stubborn.diagnostics.adapter_outcome, 'review_handoff');
  assert.deepEqual(stubborn.diagnostics.adapter_trail, ['claims_availability', 'repair_availability', 'repair_availability']);
  // Falha fechada: campo ausente ou não booleano nunca libera a resposta.
  const { claims_availability: _omitted, ...incomplete } = okVerdict;
  for (const verdict of [incomplete, { ...okVerdict, claims_availability: 'false' }]) {
    const closed = await run({ draft: 'Posso ajudar com mais alguma coisa?', verdict });
    assert.notEqual(closed.text, 'Posso ajudar com mais alguma coisa?');
    assert.equal(closed.diagnostics.adapter_trail[0], 'claims_availability');
  }
  // Resposta que só pergunta a preferência da pessoa passa.
  const ask = await run({ draft: 'Qual dia e horário você prefere?', verdict: availabilityAware });
  assert.equal(ask.text, 'Qual dia e horário você prefere?');
  assert.equal(ask.diagnostics.adapter_outcome, 'passed');
  // A regra do rascunho é do motor (scripts/test_salon_alinhamento_regras.cjs); o adaptador não a repete.
  assert.doesNotMatch(ask.generations[0][0].text, /vê a agenda/);
});

test('o tratamento da pessoa atendida é neutro: nada no motor ou no adaptador injeta o feminino', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const result = await run({ draft: 'Posso ajudar?', verdict: okVerdict });
  const sent = result.generations[0].map(part => part.text).join('\n');
  // O tratamento neutro, com exemplos, é do prompt do salão (scripts/test_salon_alinhamento_regras.cjs).
  assert.doesNotMatch(sent, /homem ou mulher|flexão de gênero/);
  assert.equal(/bem-vind[ao]/iu.test(sent), false);
  const sources = ['conversation_adapter.cjs', 'salon_engine.js'].map(file => fs.readFileSync(path.join(__dirname, file), 'utf8'));
  for (const source of sources) {
    assert.equal(/\b(a|da|à|uma|esta|essa) cliente\b/iu.test(source), false, 'instruções ao Gemini falam da pessoa atendida, sem flexão de gênero');
    assert.equal(/bem-vinda/iu.test(source), false);
  }
});

test('remove_prefix: o revisor aponta a saudação repetida; o adaptador só corta o trecho literal', async () => {
  const draft = 'Oie, meu bem! Posso conferir o horário para você.';
  const cut = await run({ draft, verdict: { ...okVerdict, remove_prefix: 'Oie, meu bem!' } });
  assert.equal(cut.text, 'Posso conferir o horário para você.');
  assert.equal(cut.diagnostics.adapter_outcome, 'prefix_removed');
  assert.match(cut.reviews[0].draft, /^Oie/);
  // Trecho que não abre o texto, ou que apagaria a resposta inteira, não é removido.
  const middle = await run({ draft, verdict: { ...okVerdict, remove_prefix: 'meu bem!' } });
  assert.equal(middle.text, draft);
  const whole = await run({ draft: 'Oie, meu bem!', verdict: { ...okVerdict, remove_prefix: 'Oie, meu bem!' } });
  assert.equal(whole.text, 'Oie, meu bem!');
  const emoji = await run({ draft: '😊 Posso ajudar.', verdict: { ...okVerdict, remove_prefix: '😊' } });
  assert.equal(emoji.text, '😊 Posso ajudar.');
  // Prefixo e convite final juntos.
  const both = await run({ draft: draft + ' Qual horário você prefere?', currentText: 'Quanto custa o corte?',
    verdict: { ...okVerdict, remove_prefix: 'Oie, meu bem!', remove_suffix: 'Qual horário você prefere?' } });
  assert.equal(both.text, 'Posso conferir o horário para você.');
});

test('resposta informativa passa, e a guarda de preço usa só o preço oficial do tenant', async () => {
  const greeting = await run({ draft: 'Tudo bem? Como posso ajudar?', verdict: okVerdict });
  assert.equal(greeting.text, 'Tudo bem? Como posso ajudar?');
  assert.equal(greeting.diagnostics.adapter_outcome, 'passed');
  assert.equal(greeting.generations.length, 1);

  const priceText = 'O corte custa R$ 140,00.';
  const priceSegment = { kind: 'catalog_price', text: priceText, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' };
  const official = await run({ ...priceQuestion, draft: priceText, verdict: okVerdict, priceReport: [priceSegment] });
  assert.equal(official.text, priceText);
  assert.equal(official.diagnostics.adapter_outcome, 'passed');
  const catalogRequest = official.requests.find(item => item.url.includes('tenant_service_catalog'));
  assert.ok(catalogRequest.url.startsWith(base + '/rest/v1/tenant_service_catalog?tenant_id=eq.' + tenant));

  // Preço sem respaldo do catálogo, ou diferente do oficial, é substituído pelo texto configurado.
  const invalid = await run({ ...priceQuestion, draft: 'O corte custa R$ 50,00.', verdict: okVerdict, repairs: noGeneration });
  assert.equal(invalid.text, priceFallback);
  assert.equal(invalid.diagnostics.adapter_outcome, 'price_fallback');
  assert.equal(invalid.diagnostics.adapter_message_source, 'template_fallback');
  assert.deepEqual(invalid.diagnostics.adapter_trail, ['price_rejected', 'repair_finish', 'repair_finish', 'repair_finish', 'repair_finish']);
  // O Gemini reescreve só a afirmação de preço; o texto reparado passa de novo pelo auditor e o preço errado não chega ao cliente.
  const rewritten = 'Esse valor eu prefiro que a equipe confirme certinho para você.';
  const composedPrice = await run({ ...priceQuestion, draft: 'O corte custa R$ 50,00.', verdict: okVerdict, repairs: [rewritten] });
  assert.equal(composedPrice.text, rewritten);
  assert.equal(composedPrice.diagnostics.adapter_outcome, 'price_repaired');
  assert.equal(composedPrice.diagnostics.adapter_message_source, 'gemini');
  // Texto reescrito sem nenhum valor não precisa do auditor; o rascunho com cifra foi auditado.
  assert.deepEqual(composedPrice.audits, ['O corte custa R$ 50,00.']);
  const wrongAmount = await run({ ...priceQuestion, draft: 'O corte custa R$ 50,00.', verdict: okVerdict, repairs: noGeneration,
    priceReport: [{ ...priceSegment, text: 'O corte custa R$ 50,00.', amount_cents: 5000 }] });
  assert.equal(wrongAmount.text, priceFallback);
  assert.equal((await run({ ...priceQuestion, draft: priceText, verdict: okVerdict, catalogPrice: 90, priceReport: [priceSegment], repairs: noGeneration })).text, priceFallback);
  // Sem texto configurado para a rejeição de preço o adaptador falha em vez de inventar uma resposta.
  await assert.rejects(run({ ...priceQuestion, draft: 'O corte custa R$ 50,00.', verdict: okVerdict, settings: {}, repairs: noGeneration }), /IC_SALON_PRICE_REPLY_UNAVAILABLE/);
  // Preço sem respaldo dentro do reparo também é barrado.
  const repairedPrice = await run({ ...priceQuestion, draft: 'Já anotei seu pedido.', verdict: claimAware, repairs: ['O corte custa R$ 50,00.'] });
  assert.equal(repairedPrice.text, tpl.review + handoff);
  assert.deepEqual(repairedPrice.diagnostics.adapter_trail, ['claims_booking', 'repair_price_rejected', 'repair_price_rejected']);
});

// Gemini real (Arte Bronze, 06/12, complexo_preco_picado_manutencao): a reescrita repetia "a manutenção dela" e o preço certo
// era reprovado de novo, porque a nova tentativa só sabia que "a tentativa anterior não pôde ser usada".
test('reescrita depois de preço reprovado recebe o nome e o valor oficiais', async () => {
  const draft = 'Bem-vindo! O corte custa R$ 140,00.';
  const vague = 'Ele custa R$ 140,00.';
  const named = 'O Corte custa R$ 140,00.';
  const segment = text => [{ kind: 'catalog_price', text, service_id: 'corte', amount_cents: 14000, price_type: 'fixed', contextual_match: false }];
  const result = await run({ ...priceQuestion, draft, repairs: [vague, named], priceReport: segment,
    verdict: body => ({ ...okVerdict, style_violation: body.draft === draft }) });
  assert.equal(result.text, named);
  assert.ok(result.diagnostics.adapter_trail.includes('repair_price_rejected'));
  const first = result.generations[1].at(-1).text;
  const second = result.generations[2].at(-1).text;
  assert.doesNotMatch(first, /valores_oficiais/);
  assert.ok(second.includes('"servico":"Corte"'), second);
  assert.ok(second.includes('"valor":"R$ 140,00"'));
  assert.match(second, /na mesma frase do valor, o nome do serviço exatamente como em valores_oficiais\.servico/);
});

// Gemini real (Arte Bronze, 06/12, cenários complexo_*): em mensagens com vários pedidos, o redator respondia só uma parte
// (ignorava o pedido de marcar, o preço do combo, a pergunta do sinal) e o revisor aprovava. O revisor agora lista, com
// citação literal, o que ficou sem resposta.
const batchText = 'Quero marcar a express pra mim e minha irmã na quinta às 9h. Sai mais barato?';
const batchQuote = 'Quero marcar a express pra mim e minha irmã na quinta às 9h';
const batchDraft = 'Para amigas que vêm juntas, a Express sai mais em conta.';

test('pedido sem resposta na mensagem atual: a correção do revisor sai sem nova geração', async () => {
  const corrected = 'Para quinta às 9h a equipe ainda vai confirmar o horário. Qual é o nome completo da sua irmã? Para amigas que vêm juntas, a Express sai mais em conta.';
  const result = await run({ currentText: batchText, draft: batchDraft,
    verdict: body => (body.draft === batchDraft ? { ...okVerdict, unanswered_quotes: [batchQuote], corrected_reply: corrected } : okVerdict) });
  assert.equal(result.text, corrected);
  assert.deepEqual(result.diagnostics.adapter_trail, ['unanswered_request', 'review_correction_sent']);
  assert.equal(result.generations.length, 1);
});

test('sem correção do revisor, a reescrita recebe os trechos sem resposta', async () => {
  const fixed = 'Na quinta às 9h a equipe confirma o horário. Qual é o nome completo da sua irmã?';
  const result = await run({ currentText: batchText, draft: batchDraft, repairs: [fixed],
    verdict: body => (body.draft === batchDraft ? { ...okVerdict, unanswered_quotes: [batchQuote] } : okVerdict) });
  assert.equal(result.text, fixed);
  const guidance = result.generations.at(-1).map(part => part.text).join(' ');
  assert.ok(guidance.includes(batchQuote));
  assert.match(guidance, /não é respondido: diga que a equipe responde isso por aqui/);
});

test('trecho sem resposta que não está na mensagem atual é ignorado', async () => {
  const result = await run({ currentText: 'Qual o endereço?', draft: 'Fica na Rua Rubis.',
    verdict: { ...okVerdict, unanswered_quotes: ['quero cancelar', '', 7] } });
  assert.equal(result.text, 'Fica na Rua Rubis.');
  assert.equal(result.diagnostics.adapter_outcome, 'passed');
});

test('pedido sem resposta com passagem necessária: a correção mantém a passagem', async () => {
  const currentText = 'Estou grávida, posso fazer? E quanto custa o corte?';
  const draft = 'A equipe vai falar com você por aqui sobre isso.' + handoff;
  const corrected = 'O Corte custa R$ 140,00. Sobre a gestação, a equipe responde você por aqui.' + handoff;
  const result = await run({ currentText, draft, priceRequestQuote: 'quanto custa o corte?',
    priceReport: message => (message.startsWith('O Corte')
      ? [{ kind: 'catalog_price', text: 'O Corte custa R$ 140,00.', service_id: 'corte', amount_cents: 14000, price_type: 'fixed', contextual_match: false },
        { kind: 'non_price', text: message.slice('O Corte custa R$ 140,00.'.length) }]
      : [{ kind: 'non_price', text: message }]),
    verdict: body => (body.draft === draft ? { ...okVerdict, unanswered_quotes: ['quanto custa o corte?'], corrected_reply: corrected } : okVerdict) });
  assert.ok(result.text.startsWith('O Corte custa R$ 140,00.'), result.text);
  assert.ok(result.text.endsWith(handoff));
  assert.equal(result.text.split('[HUMANO_SOLICITADO]').length, 2);
});

// Registro que deixa de fora o pedido para outra pessoa (Gemini real 07/12, Arte Bronze: a sogra sumia depois do recibo).
const companion = 'minha mãe pode ir junto no mesmo horário?';
const followText = 'Para a sua mãe, me passa o nome completo dela que eu registro o pedido dela separado?';
const companionVerdict = body => (body.booking ? { ...withEvidence, unanswered_quotes: [companion] } : okVerdict);

test('registro que deixa a outra pessoa de fora: o seguimento do Gemini vai ao motor, e a resposta continua só a marcação', async () => {
  const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText] });
  assert.equal(result.text, tag);
  assert.equal(result.followUp, followText);
  assert.equal(result.diagnostics.adapter_outcome, 'creation_allowed');
  assert.ok(result.diagnostics.adapter_trail.includes('creation_follow_up'));
  const guidance = result.generations.at(-1).map(part => part.text).join(' ');
  assert.ok(guidance.includes(companion));
  assert.match(guidance, /pedido_registrado/);
});

test('registro sem nada de fora: nenhum seguimento e nenhuma geração a mais', async () => {
  const result = await run();
  assert.equal(result.followUp, '');
  assert.equal(result.generations.length, 1);
});

test('seguimento que afirma o registro da outra pessoa é descartado e o recibo sai sozinho', async () => {
  // O seguimento passa pela checagem rápida (revisão do branch, 07/12: a revisão completa estourava o prazo).
  const result = await run({ currentText: 'E ' + companion, repairs: ['Já registrei a sua mãe também!'],
    verdict: companionVerdict, quick: { claims_registration: true, defers_to_team: false } });
  assert.equal(result.text, tag);
  assert.equal(result.followUp, '');
});

test('trecho do revisor que não está na mensagem atual não gera seguimento', async () => {
  const result = await run({ verdict: body => (body.booking ? { ...withEvidence, unanswered_quotes: ['quero cancelar'] } : okVerdict) });
  assert.equal(result.followUp, '');
  assert.equal(result.generations.length, 1);
});

test('seguimento sai sem marcações', async () => {
  const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText + ' [HUMANO_SOLICITADO]'] });
  assert.equal(result.followUp, followText);
});

test('sem tempo para o seguimento, o recibo sai sozinho', async () => {
  const realNow = Date.now;
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    // A revisão do registro "demora" 34 s: restam 6 s, menos que QUICK_MIN_MS (7 s).
    const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText],
      onRequest: options => { if (isReviewRequest(options)) clock += 34000; } });
    assert.equal(result.text, tag);
    assert.equal(result.followUp, '');
    assert.ok(result.diagnostics.adapter_trail.includes('repair_no_time'));
  } finally {
    Date.now = realNow;
  }
});

test('revisor do registro recebe a regra de unanswered_quotes para o que o registro não cobre', async () => {
  const result = await run();
  const system = result.requests.find(isReviewRequest).body.system_instruction.parts[0].text;
  assert.match(system, /Na conferência de um registro \(com booking\), liste em unanswered_quotes/);
  // A conferência do registro não tem rascunho: a regra da lista vazia não pode valer para ela (Gemini real 07/12: lista vazia).
  assert.doesNotMatch(system, /Sem rascunho ou sem nada assim, use lista vazia/);
  assert.match(system, /Sem rascunho e sem booking, ou sem nada assim, use lista vazia/);
});

// Pergunta própria do registro (Gemini real 07/12, 14h48: o revisor devolveu unanswered_quotes vazio e a sogra sumiu).
test('revisor sem trecho pendente: a pergunta do registro acha a outra pessoa e o seguimento sai', async () => {
  const result = await run({ currentText: 'E ' + companion, verdict: withEvidence, leftover: [companion], repairs: [followText] });
  assert.equal(result.text, tag);
  assert.equal(result.followUp, followText);
  assert.equal(result.leftoverChecks.length, 1);
  assert.equal(result.leftoverChecks[0].current_message, 'E ' + companion);
  assert.ok(result.leftoverChecks[0].pedido_registrado);
  assert.ok(result.diagnostics.adapter_trail.includes('creation_follow_up'));
});

test('revisor já listou o trecho: a pergunta do registro não é feita', async () => {
  const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText] });
  assert.equal(result.followUp, followText);
  assert.equal(result.leftoverChecks.length, 0);
});

test('pergunta do registro sem nada de fora: só o recibo, sem geração a mais', async () => {
  const result = await run();
  assert.equal(result.leftoverChecks.length, 1);
  assert.equal(result.generations.length, 1);
  assert.equal(result.followUp, '');
  assert.deepEqual(result.diagnostics.adapter_trail, []);
});

test('pergunta do registro com falha: o recibo sai sozinho e a causa vai ao diagnóstico', async () => {
  const causes = { fail: 'creation_leftover_timeout', invalid: 'creation_leftover_invalid', truncated: 'creation_leftover_finish' };
  for (const [leftover, cause] of Object.entries(causes)) {
    const result = await run({ currentText: 'E ' + companion, verdict: withEvidence, leftover, repairs: [followText] });
    assert.equal(result.text, tag);
    assert.equal(result.diagnostics.adapter_outcome, 'creation_allowed');
    assert.equal(result.followUp, '');
    assert.ok(result.diagnostics.adapter_trail.includes('creation_leftover_unavailable'), leftover);
    assert.ok(result.diagnostics.adapter_trail.includes(cause), leftover + ' ' + JSON.stringify(result.diagnostics.adapter_trail));
  }
});

test('mensagem atual só com o nome: a pergunta do registro não é feita', async () => {
  const result = await run({ currentText: name, nameInContents: true });
  assert.equal(result.text, tag);
  assert.equal(result.leftoverChecks.length, 0);
});

test('trecho da pergunta do registro fora da mensagem atual é ignorado', async () => {
  const result = await run({ leftover: ['quero cancelar'] });
  assert.equal(result.followUp, '');
  assert.equal(result.generations.length, 1);
});

// LEFTOVER_MIN_MS = 13 s (6 s da pergunta + 7 s do seguimento com a checagem rápida). O relógio fica parado fora da revisão.
const leftoverAt = async elapsed => {
  const realNow = Date.now;
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    return await run({ currentText: 'E ' + companion, verdict: withEvidence, leftover: [companion], repairs: [followText],
      onRequest: options => { if (isReviewRequest(options)) clock += elapsed; } });
  } finally {
    Date.now = realNow;
  }
};

test('sem 13 s antes do prazo, a pergunta do registro não é feita e deixa rastro', async () => {
  const result = await leftoverAt(27001);
  assert.equal(result.text, tag);
  assert.equal(result.leftoverChecks.length, 0);
  assert.equal(result.followUp, '');
  assert.ok(result.diagnostics.adapter_trail.includes('creation_leftover_no_time'));
});

test('com 13 s exatos antes do prazo, a pergunta do registro é feita', async () => {
  const result = await leftoverAt(27000);
  assert.equal(result.leftoverChecks.length, 1);
  assert.equal(result.followUp, followText);
});

test('seguimento usa a checagem rápida, sem segunda revisão completa', async () => {
  const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText] });
  assert.equal(result.followUp, followText);
  assert.equal(result.reviews.length, 1);
  assert.equal(result.quickChecks.length, 1);
  assert.deepEqual(result.quickChecks[0].pedidos_registrados.at(-1), { nome: name, servicos: 'Corte', data: '2099-09-29', hora: '10:00' });
  assert.equal(result.quickChecks[0].message, followText);
});

test('seguimento que deixa algo para a equipe vai ao motor com a marcação de transferência', async () => {
  const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText],
    quick: { claims_registration: false, defers_to_team: true } });
  assert.equal(result.followUp, followText + ' [HUMANO_SOLICITADO]');
});

test('checagem rápida indisponível: o seguimento não sai', async () => {
  const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText], quick: 'fail' });
  assert.equal(result.text, tag);
  assert.equal(result.followUp, '');
});

test('checagem rápida: modelo do atendimento, JSON e prazo curto', async () => {
  const settings = { appointment_request: {}, price_rejection_template: priceFallback, review_model: 'gemini-3.6-flash' };
  const result = await run({ settings, currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText] });
  const check = result.requests.find(r => String(r.body?.system_instruction?.parts?.[0]?.text || '').startsWith('Você confere uma mensagem que um salão vai enviar'));
  assert.ok(check, 'checagem rápida enviada');
  assert.ok(check.url.includes('/models/gemini-test:'));
  assert.equal(check.timeout, 5500);
  assert.equal(check.body.generationConfig.responseMimeType, 'application/json');
  assert.ok(check.body.generationConfig.maxOutputTokens >= 4000);
});

test('pergunta do registro: modelo do atendimento, JSON, limite de saída e o texto do prompt', async () => {
  const settings = { appointment_request: {}, price_rejection_template: priceFallback, review_model: 'gemini-3.6-flash' };
  const result = await run({ settings });
  const check = result.requests.find(r => String(r.body?.system_instruction?.parts?.[0]?.text || '')
    .startsWith('Você confere o que um pedido de agendamento registrado deixou de fora'));
  assert.ok(check, 'pergunta do registro enviada');
  assert.ok(check.url.includes('/models/gemini-test:'));
  assert.equal(check.timeout, 5500);
  assert.equal(check.body.generationConfig.responseMimeType, 'application/json');
  assert.equal(check.body.generationConfig.temperature, 0);
  assert.ok(check.body.generationConfig.maxOutputTokens >= 4000);
  assert.match(check.body.system_instruction.parts[0].text, /Não entram: o próprio pedido/);
  assert.match(check.body.system_instruction.parts[0].text, /nunca copie dele/);
});

// Registro com dia ou horário que a pessoa não disse (Gemini real 07/12, 14h48: sábado 13:00 no lugar da quarta 10:30).
const slotCorrection = 'Para a sua mãe, posso registrar o Corte na quarta, às 10:30?';
const slotVerdict = extra => body => (body.booking ? { ...withEvidence, slot_stated: false, corrected_reply: slotCorrection, ...extra } : okVerdict);

test('registro com dia ou horário não dito: a correção do revisor do registro sai sem reescrita nem nova revisão', async () => {
  const result = await run({ verdict: slotVerdict() });
  assert.equal(result.text, slotCorrection);
  assert.equal(result.diagnostics.adapter_outcome, 'review_correction');
  assert.deepEqual(result.diagnostics.adapter_trail, ['slot_unstated', 'review_correction_sent']);
  assert.equal(result.reviews.length, 1);
  assert.equal(result.generations.length, 1);
});

// Gemini real 26/12 (Arte Bronze, "segunda, mesmo horário"): a hora inventada ia pronta ao revisor e ele a aprovava. Agora ele
// não a recebe: escreve a hora que leu na conversa e o código compara com a do registro.
test('hora do registro: o revisor não a recebe, e só a hora lida na conversa autoriza gravar', async () => {
  const heard = stated_time => run({ verdict: body => (body.booking ? { ...withEvidence, stated_time } : okVerdict) });
  const allowed = await heard('10:00');
  assert.equal(allowed.text, tag);
  const request = allowed.requests.find(isReviewRequest).body;
  const { booking } = JSON.parse(request.contents[0].parts[0].text);
  assert.equal(booking.date, '2099-09-29');
  assert.equal('time' in booking, false);
  assert.ok(request.generationConfig.responseSchema.required.includes('stated_time'));
  // "10 da noite" não é 10:00: a comparação é exata.
  for (const other of ['', '15:00', '10:30', '22:00', 'de manhã', undefined]) {
    const refused = await heard(other);
    assert.equal(refused.text, repairText, String(other));
    assert.deepEqual(refused.diagnostics.adapter_trail, ['slot_unstated'], String(other));
  }
});

test('revisor sabe que é madrugada: "amanhã" sem data é o dia que está começando', async t => {
  const calendarAt = async now => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
    const { body } = (await run()).requests.find(isReviewRequest);
    t.mock.timers.reset();
    return { calendar: JSON.parse(body.contents[0].parts[0].text).calendar, rules: body.system_instruction.parts[0].text };
  };
  const night = await calendarAt('2026-12-23T03:09:00Z');
  assert.equal(night.calendar.madrugada, true);
  assert.match(night.rules, /Com calendar\.madrugada, “amanhã” dito agora, sem data nem dia da semana, é o dia que está começando/);
  assert.equal('madrugada' in (await calendarAt('2026-12-23T13:00:00Z')).calendar, false);
});

test('correção do revisor do registro com marcação de ação é descartada e segue a reescrita', async () => {
  const result = await run({ verdict: slotVerdict({ corrected_reply: slotCorrection + ' [ACAO: CRIAR_AGENDAMENTO|nome=Ana Souza]' }) });
  assert.equal(result.text, repairText);
  assert.ok(result.diagnostics.adapter_trail.includes('review_correction_invalid'));
});

test('correção do revisor do registro só vale para dia ou horário não dito', async () => {
  const result = await run({ verdict: body => (body.booking ? { ...withEvidence, recipient_assumed: true, corrected_reply: slotCorrection } : okVerdict) });
  assert.equal(result.text, repairText);
  assert.ok(!result.diagnostics.adapter_trail.includes('review_correction_sent'));
});

// Revisão do branch (07/12): sem segunda revisão, nada confere o aviso de passagem da correção do registro.
test('correção do revisor do registro com passagem para a equipe é descartada e segue a reescrita', async () => {
  const result = await run({ verdict: slotVerdict({ corrected_reply: slotCorrection + ' [HUMANO_SOLICITADO]' }) });
  assert.equal(result.text, repairText);
  assert.ok(result.diagnostics.adapter_trail.includes('review_correction_invalid'));
  assert.ok(!result.diagnostics.adapter_trail.includes('review_correction_sent'));
});

// Revisão do branch (07/12): a prova do pedido de preço do revisor do registro chega ao auditor da correção.
test('correção do revisor do registro com preço pedido usa a prova do revisor no auditor', async () => {
  const priced = 'O Corte custa R$ 140,00. Posso registrar na quarta, às 10:30?';
  const lead = 'O Corte custa R$ 140,00.';
  const currentText = 'Quanto custa o corte? Pode ser quarta?';
  const result = await run({ currentText,
    verdict: slotVerdict({ corrected_reply: priced, price_request_quote: 'Quanto custa o corte?' }),
    priceReport: message => (message.startsWith(lead)
      ? [{ kind: 'catalog_price', text: lead, service_id: 'corte', amount_cents: 14000, price_type: 'fixed', contextual_match: false },
        { kind: 'non_price', text: message.slice(lead.length) }]
      : [{ kind: 'non_price', text: message }]) });
  assert.equal(result.text, priced);
  assert.ok(result.diagnostics.adapter_trail.includes('review_correction_sent'), JSON.stringify(result.diagnostics));
});

// Revisão do branch (07/12): outro desvio no mesmo veredito tem orientação própria; a correção não vale.
test('correção do revisor do registro não vale com destinatária ou nome em dúvida no mesmo veredito', async () => {
  for (const extra of [{ recipient_assumed: true }, { wrong_contact_name: true }, { name_implausible: true }]) {
    const result = await run({ verdict: slotVerdict(extra) });
    assert.equal(result.text, repairText, JSON.stringify(extra));
    assert.ok(!result.diagnostics.adapter_trail.includes('review_correction_sent'), JSON.stringify(extra));
  }
});

// Revisão do branch (07/12, ponto 7 do plano): a correção do registro sai sem segunda revisão; a checagem rápida barra
// a afirmação de registro que não houve.
test('correção do revisor do registro que afirma registro é descartada pela checagem rápida', async () => {
  const result = await run({ verdict: slotVerdict(), quick: { claims_registration: true, defers_to_team: false } });
  assert.equal(result.text, repairText);
  assert.ok(result.diagnostics.adapter_trail.includes('review_correction_claim'));
  assert.ok(!result.diagnostics.adapter_trail.includes('review_correction_sent'));
});

test('correção do revisor do registro conferida pela checagem rápida com os pedidos já existentes', async () => {
  const result = await run({ verdict: slotVerdict() });
  assert.equal(result.text, slotCorrection);
  assert.equal(result.quickChecks.length, 1);
  assert.equal(result.quickChecks[0].message, slotCorrection);
  assert.ok(Array.isArray(result.quickChecks[0].pedidos_registrados));
});

// Prazo (Gemini real 07/12, 15h03): a reescrita reprovada trazia uma correção boa do revisor, e o adaptador gerava outra
// reescrita, cuja revisão estourava os 40 s. A correção passa a valer uma vez, com a checagem rápida e o auditor.
const styleDraft = 'Seja bem-vinda! Qual horário você prefere?';
const repairFix = 'Qual dia e horário ficam bons para o corte?';
const repairVerdict = body => (body.draft === styleDraft ? { ...okVerdict, style_violation: true }
  : body.draft === repairText ? { ...okVerdict, claims_registration: true, corrected_reply: repairFix } : okVerdict);

test('reescrita reprovada com correção do revisor: a correção sai sem nova reescrita nem nova revisão', async () => {
  const result = await run({ draft: styleDraft, verdict: repairVerdict });
  assert.equal(result.text, repairFix);
  assert.ok(result.diagnostics.adapter_trail.includes('repair_correction_sent'), JSON.stringify(result.diagnostics.adapter_trail));
  assert.equal(result.reviews.length, 2);
  assert.equal(result.generations.length, 2);
});

test('correção da reescrita que afirma registro na checagem rápida não sai', async () => {
  const result = await run({ draft: styleDraft, verdict: repairVerdict, quick: { claims_registration: true, defers_to_team: false } });
  assert.notEqual(result.text, repairFix);
  assert.ok(result.diagnostics.adapter_trail.includes('repair_correction_claim'), JSON.stringify(result.diagnostics.adapter_trail));
});

test('correção da reescrita que deixa algo para a equipe sai com a passagem', async () => {
  const result = await run({ draft: styleDraft, verdict: repairVerdict, quick: { claims_registration: false, defers_to_team: true } });
  assert.equal(result.text, repairFix + ' [HUMANO_SOLICITADO]');
});

test('regra do corrected_reply não promete segunda revisão', async () => {
  const result = await run();
  const system = result.requests.find(isReviewRequest).body.system_instruction.parts[0].text;
  assert.doesNotMatch(system, /Essa resposta é revisada de novo antes de sair/);
  assert.match(system, /Essa resposta passa por conferência antes de sair/);
});

test('revisor do registro recebe a regra de corrected_reply quando o registro não sai', async () => {
  const result = await run();
  const system = result.requests.find(isReviewRequest).body.system_instruction.parts[0].text;
  assert.match(system, /Na conferência de um registro \(com booking\) em que slot_stated é false ou stated_time é vazio, escreva em corrected_reply/);
  assert.doesNotMatch(system, /Sem problema ou sem rascunho, use texto vazio/);
});

test('revisor do registro: a alternativa não substitui o pedido', async () => {
  const result = await run();
  const system = result.requests.find(isReviewRequest).body.system_instruction.parts[0].text;
  assert.match(system, /um dia ou horário dito só como alternativa, para o caso de o primeiro não dar certo, não substitui o pedido/);
});

test('reescrita do registro sem dia ou horário: a alternativa não substitui o pedido', async () => {
  const result = await run({ verdict: body => (body.booking ? { ...withEvidence, slot_stated: false } : okVerdict) });
  const guidance = JSON.stringify(result.generations.at(-1));
  assert.match(guidance, /não substitui o pedido/);
  assert.match(guidance, /pergunte em uma frase curta se pode registrar nesse dia e horário/);
  // A frase que o teste antigo de slot_unstated confere continua no caso em que a pessoa ainda não disse.
  assert.match(guidance, /não disse nem aceitou o dia e o horário/);
});

test('revisor recebe o campo unanswered_quotes no contrato', async () => {
  const result = await run({ draft: 'Tudo bem? Como posso ajudar?', verdict: okVerdict });
  const review = result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body;
  assert.match(review.system_instruction.parts[0].text, /Em unanswered_quotes liste/);
  const schema = review.generationConfig.responseSchema;
  assert.ok(schema.required.includes('unanswered_quotes'));
  assert.deepEqual(schema.properties.unanswered_quotes, { type: 'ARRAY', items: { type: 'STRING' } });
});

test('preço reprovado: o reparo corrige só a afirmação de preço e preserva o resto; o auditor indisponível é diagnosticado à parte', async () => {
  const draft = 'O corte custa R$ 50,00. Amanhã atendemos até as 18h.';
  const fixed = 'O Corte custa R$ 140,00. Amanhã atendemos até as 18h.';
  const report = message => (message === fixed
    ? [{ kind: 'catalog_price', text: 'O Corte custa R$ 140,00.', service_id: 'corte', amount_cents: 14000, price_type: 'fixed' },
      { kind: 'non_price', text: ' Amanhã atendemos até as 18h.' }]
    : [{ kind: 'reject', text: 'O corte custa R$ 50,00.' }, { kind: 'non_price', text: ' Amanhã atendemos até as 18h.' }]);
  const repaired = await run({ ...priceQuestion, draft, verdict: okVerdict, priceReport: report, repairs: [fixed] });
  assert.equal(repaired.text, fixed, 'o resto da resposta (horário de atendimento) é preservado');
  assert.equal(repaired.diagnostics.adapter_outcome, 'price_repaired');
  assert.deepEqual(repaired.diagnostics.adapter_trail, ['price_rejected']);
  assert.deepEqual(repaired.audits, [draft, fixed], 'o texto reparado passa de novo pelo auditor');
  const instruction = repaired.generations.at(-1).at(-1).text;
  assert.ok(instruction.includes('Amanhã atendemos até as 18h.'), 'o rascunho vai ao reparo para preservar o resto');
  assert.match(instruction, /valor oficial do serviço exato se a pessoa pediu preço/);
  assert.match(instruction, /na mesma frase do valor, o nome do serviço exatamente como em valores_oficiais\.servico/);
  // Diagnóstico: motivo, trecho do rascunho da IA e segmentos reprovados.
  const audit = repaired.diagnostics.adapter_price_audit;
  assert.equal(audit.kind, 'rejected');
  assert.equal(audit.draft_excerpt, draft);
  assert.deepEqual(audit.rejected_segments, [{ kind: 'reject', service_id: null, text: 'O corte custa R$ 50,00.' }]);
  // Reparo que mantém o preço errado: nunca vai ao cliente; o template é o último recurso.
  const stubborn = await run({ ...priceQuestion, draft, verdict: okVerdict, priceReport: report, repairs: [draft] });
  assert.equal(stubborn.text, priceFallback);
  assert.equal(stubborn.diagnostics.adapter_outcome, 'price_fallback');
  assert.deepEqual(stubborn.diagnostics.adapter_trail, ['price_rejected', 'repair_price_rejected', 'repair_price_rejected', 'repair_price_rejected', 'repair_price_rejected']);
  // "Preço só a pedido" é regra do motor (scripts/test_salon_alinhamento_regras.cjs); o adaptador não a repete.
  assert.doesNotMatch(repaired.generations[0][0].text, /Informe preço somente/);

  // Auditor indisponível (429, timeout, resposta truncada, JSON inválido) não é preço reprovado.
  const cases = [['http429', 'error_429'], ['timeout', 'timeout'], ['truncated', 'finish_MAX_TOKENS'], ['invalid_json', 'invalid_json']];
  for (const [auditFail, reason] of cases) {
    // Reparos que insistem no valor: sem auditor, a frase fixa é o último recurso.
    const down = await run({ draft: 'O corte custa R$ 140,00.', verdict: okVerdict, auditFail, repairs: ['O corte custa R$ 140,00.'] });
    assert.equal(down.text, priceFallback, auditFail);
    assert.equal(down.diagnostics.adapter_trail[0], 'price_audit_unavailable');
    assert.equal(down.diagnostics.adapter_trail.includes('price_rejected'), false);
    assert.deepEqual(down.diagnostics.adapter_trail.slice(1), Array(4).fill('repair_price_audit_unavailable'));
    // Reparo sem nenhum valor sai normalmente, mesmo com o auditor fora do ar.
    const plain = await run({ draft: 'O corte custa R$ 140,00.', verdict: okVerdict, auditFail });
    assert.equal(plain.text, repairText, auditFail);
    assert.deepEqual(down.diagnostics.adapter_price_audit, { kind: 'unavailable', reason, draft_excerpt: 'O corte custa R$ 140,00.' });
  }
  // Relatório que não reconstrói a mensagem é defeito do auditor.
  const broken = await run({ draft: 'O corte custa R$ 140,00.', verdict: okVerdict, priceReport: [{ kind: 'non_price', text: 'outra coisa' }], repairs: noGeneration });
  assert.equal(broken.diagnostics.adapter_price_audit.reason, 'invalid_report');
  // O relatório errado ganha uma nova tentativa antes de virar indisponibilidade do auditor.
  assert.deepEqual(broken.diagnostics.adapter_trail.slice(0, 2), ['price_audit_retry', 'price_audit_unavailable']);
});

// Pedido de revisão (revisor do salão), para os testes que mexem no relógio do turno.
const isReviewRequest = options => String(options.body?.system_instruction?.parts?.[0]?.text || '').startsWith('Valide a resposta do salão');

test('auditor que separa outro texto tenta de novo uma vez e o preço certo sai', async () => {
  const priceText = 'O corte custa R$ 140,00.';
  const priceSegment = { kind: 'catalog_price', text: priceText, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' };
  let calls = 0;
  const result = await run({ ...priceQuestion, draft: priceText, verdict: okVerdict,
    priceReport: () => (++calls === 1 ? [{ kind: 'non_price', text: 'Quanto custa o corte?' }] : [priceSegment]) });
  assert.equal(result.text, priceText);
  assert.deepEqual(result.audits, [priceText, priceText]);
  assert.ok(result.diagnostics.adapter_trail.includes('price_audit_retry'));
  assert.equal(result.diagnostics.adapter_price_audit, undefined);
});

test('auditor errado duas vezes: uma nova tentativa só, e o caminho de reserva de hoje', async () => {
  const draft = 'O corte custa R$ 140,00.';
  const result = await run({ draft, verdict: okVerdict, priceReport: [{ kind: 'non_price', text: 'outra coisa' }], repairs: noGeneration });
  assert.equal(result.audits.filter(message => message === draft).length, 2);
  assert.equal(result.diagnostics.adapter_price_audit.reason, 'invalid_report');
});

test('sem 6 s antes do prazo das revisões, o auditor não tenta de novo', async () => {
  const draft = 'O corte custa R$ 140,00.';
  const realNow = Date.now;
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    // A revisão "demora" 35 s no relógio do turno: restam 5 s para a auditoria.
    const result = await run({ draft, verdict: okVerdict, priceReport: [{ kind: 'non_price', text: 'outra coisa' }], repairs: noGeneration,
      onRequest: options => { if (isReviewRequest(options)) clock += 35000; } });
    assert.equal(result.audits.filter(message => message === draft).length, 1);
    assert.ok(!result.diagnostics.adapter_trail.includes('price_audit_retry'));
  } finally {
    Date.now = realNow;
  }
});

test('o auditor separa só o campo message; os outros campos são contexto', () => {
  const { auditPrompt } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  assert.match(auditPrompt, /Particione o campo message inteiro/);
  assert.match(auditPrompt, /current_customer_message e conversation_context são só contexto: nunca os copie nos trechos/);
});

test('remove_suffix só corta o convite indevido; o pedido explícito de agendamento é preservado; emoji não é cortado', async () => {
  const priceText = 'O corte custa R$ 140,00.';
  const question = 'Qual horário você prefere para amanhã?';
  const withFollowup = priceText + '\n\n' + question;
  const priceSegment = { kind: 'catalog_price', text: priceText, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' };
  const filtered = await run({ draft: withFollowup, currentText: 'Quanto custa o corte?',
    priceRequestQuote: 'Quanto custa o corte?', verdict: { ...okVerdict, remove_suffix: question }, priceReport: [priceSegment] });
  assert.equal(filtered.text, priceText);
  assert.equal(filtered.diagnostics.adapter_outcome, 'suffix_removed');
  const requested = await run({ draft: withFollowup, currentText: 'Quanto custa o corte? Quero marcar para amanhã.',
    priceRequestQuote: 'Quanto custa o corte?', verdict: okVerdict, priceReport: [priceSegment, { kind: 'non_price', text: '\n\n' + question }] });
  assert.equal(requested.text, withFollowup);
  assert.equal(requested.diagnostics.adapter_outcome, 'passed');
  assert.equal(requested.reviews[0].current, 'Quanto custa o corte? Quero marcar para amanhã.');
  const emoji = await run({ draft: 'Tudo bem? 😊', verdict: { ...okVerdict, remove_suffix: '😊' } });
  assert.equal(emoji.text, 'Tudo bem? 😊');
  assert.equal(emoji.diagnostics.adapter_outcome, 'passed');
  // Trecho que não termina o texto não é removido.
  const middle = await run({ draft: 'Tudo bem? Posso ajudar.', verdict: { ...okVerdict, remove_suffix: 'Tudo bem?' } });
  assert.equal(middle.text, 'Tudo bem? Posso ajudar.');
});

test('agendamento em andamento: a pergunta para seguir nunca é cortada (regressão "só a mão mesmo")', async () => {
  const question = 'Para qual dia e horário você quer marcar para ela?';
  const draft = 'Perfeito, mão tradicional para ela então. ' + question;
  const kept = await run({ draft, currentText: 'deixa, só a mão mesmo',
    verdict: { ...okVerdict, remove_suffix: question, booking_in_progress: true } });
  assert.equal(kept.text, draft);
  assert.equal(kept.diagnostics.adapter_outcome, 'passed');
});

test('reservas futuras da mesma pessoa entram como contexto e exigem existing_acknowledged', async () => {
  const samePersonOtherSlot = { ...otherSlot, contact_name: name };
  const known = [{ nome: name, servicos: 'Corte', data: 'quarta-feira, 30 de setembro', hora: '14:30', status: 'confirmed' }];
  const acknowledged = await run({ appointments: [samePersonOtherSlot] });
  assert.equal(acknowledged.text, tag);
  assert.equal(acknowledged.diagnostics.adapter_outcome, 'creation_allowed');
  assert.deepEqual(acknowledged.reviews[0].booking.existing_appointments, known);
  assert.match(acknowledged.generations[0][0].text, /RESERVAS FUTURAS DESTE CONTATO[^.]*"servicos":"Corte"[^.]*"hora":"14:30"/);

  const pending = await run({ appointments: [samePersonOtherSlot], verdict: { ...withEvidence, existing_acknowledged: false } });
  assert.equal(pending.text, repairText);
  assert.deepEqual(pending.diagnostics.adapter_trail, ['existing_not_acknowledged']);
  assert.match(pending.generations.at(-1).at(-1).text, /cite serviço, dia e hora da reserva existente/);
  assert.match(pending.generations.at(-1).at(-1).text, /atendimento a mais ou uma mudança/);

  // Reproduz o turno real ("13:30 tá bom"): o modelo devolvia só a tag nos dois reparos (repair_empty, repair_empty) porque o
  // contexto do reparo ainda mandava "devolver somente a tag". O reparo agora suspende o registro e remove essa regra.
  const tagOnlyModel = parts => (parts[0].text.includes('devolva somente a tag de registro') ? tag : repairText);
  const accepted = await run({ appointments: [samePersonOtherSlot], verdict: { ...withEvidence, existing_acknowledged: false }, repairs: tagOnlyModel });
  assert.equal(accepted.text, repairText);
  assert.equal(accepted.diagnostics.adapter_outcome, 'repaired');
  assert.deepEqual(accepted.diagnostics.adapter_trail, ['existing_not_acknowledged']);
  const repairParts = accepted.generations.at(-1);
  assert.equal(repairParts[0].text.includes('devolva somente a tag'), false);
  assert.match(repairParts.at(-1).text, /NÃO devolva tag/);
  assert.match(repairParts.at(-1).text, /Ignore qualquer regra anterior/);
  // Um modelo que ainda devolvesse só a tag cairia no erro técnico: o diagnóstico continua registrando repair_empty.
  const stubbornTag = await run({ appointments: [samePersonOtherSlot], verdict: { ...withEvidence, existing_acknowledged: false }, repairs: [tag] });
  assert.deepEqual(stubbornTag.diagnostics.adapter_trail, ['existing_not_acknowledged', 'repair_empty', 'repair_empty']);

  // Reservas passadas, canceladas ou concluídas não são reservas futuras nem exigem confirmação.
  const history = await run({ appointments: [
    past('h1', 'cancelled', '2099-09-29T13:00:00Z'), past('h2', 'completed', '2026-01-10T13:00:00Z'),
    past('h3', 'confirmed', '2026-01-11T13:00:00Z'),
  ] });
  assert.equal(history.text, tag);
  assert.deepEqual(history.reviews[0].booking.existing_appointments, []);
  assert.match(history.generations[0][0].text, /HISTÓRICO DE AGENDAMENTOS/);
  assert.equal(history.generations[0][0].text.includes('RESERVAS FUTURAS'), false);
});

test('tag igual a um pedido pendente já gravado responde sem nova ação', async () => {
  const pending = { ...sameSlot, id: 'apt-p', contact_name: name, status: 'pending_confirmation' };
  const result = await run({ appointments: [pending] });
  assert.equal(result.text, repairText);
  assert.deepEqual(result.diagnostics.adapter_trail, ['repeated_pending']);
  assert.equal(result.reviews.length, 1);
  assert.equal(result.reviews[0].booking, null);
  // O rascunho refeito repetiu o mesmo pedido: segue o caminho de antes, com uma geração a mais do rascunho.
  assert.equal(result.generations.filter(parts => parts.length === 2).length, 2);
});

// Gemini real 07/12, sogra turno 3: a mensagem trazia os dados da Aparecida, mas o rascunho repetiu a tag pendente da Jéssica.
// As reescritas sem tag tentavam registrar a Aparecida e eram descartadas (repair_tag); o turno ia para a equipe.
test('tag repetida de um pedido pendente: o rascunho é refeito uma vez e o pedido novo segue o registro normal', async () => {
  const jessica = 'Jéssica Prado';
  const pending = { ...otherSlot, id: 'apt-p', contact_name: jessica, status: 'pending_confirmation' };
  const repeatedTag = '[ACAO: CRIAR_AGENDAMENTO|nome=' + jessica + '|servico=Corte|data=2099-09-30|hora=14:30|status=pending_confirmation]';
  const retryMarker = /A tag do rascunho anterior repete o pedido pendente de Jéssica Prado/;
  const result = await run({ appointments: [pending], draft: parts => (retryMarker.test(parts[0].text) ? tag : 'Perfeito! ' + repeatedTag) });
  assert.equal(result.text, tag);
  assert.equal(result.diagnostics.adapter_outcome, 'creation_allowed');
  assert.deepEqual(result.diagnostics.adapter_trail, ['repeated_pending_regenerated']);
  assert.equal(result.reviews[0].booking.name, name);

  // O rascunho refeito responde sem tag: essa resposta segue a revisão normal, sem a reescrita do repeated_pending.
  const plain = 'Combinado, a Jéssica segue no pedido de terça. Mais alguma coisa?';
  const answered = await run({ appointments: [pending], verdict: okVerdict,
    draft: parts => (retryMarker.test(parts[0].text) ? plain : repeatedTag) });
  assert.equal(answered.text, plain);
  assert.deepEqual(answered.diagnostics.adapter_trail, ['repeated_pending_regenerated']);
  assert.equal(answered.generations.filter(parts => parts.length > 2).length, 0);

  // Falha ao refazer o rascunho: o turno segue o caminho de antes (repeated_pending e reescrita sem tag).
  let draftCalls = 0;
  const failed = await run({ appointments: [pending], onRequest: options => {
    const parts = options.body?.system_instruction?.parts;
    if (parts?.length === 2 && retryMarker.test(parts[0].text) && ++draftCalls) throw Error('The service timed out');
  }, draft: repeatedTag });
  assert.equal(failed.text, repairText);
  assert.deepEqual(failed.diagnostics.adapter_trail, ['repeated_pending']);
  assert.equal(draftCalls, 1);
});

test('mesmo horário de uma reserva existente: o Gemini escreve o aviso com os dados do sistema e a equipe assume', async () => {
  const booking = { ...sameSlot, contact_name: name };
  const written = 'Vi que você já tem Corte na terça-feira, 29 de setembro, às 10:00. A equipe vai olhar esse horário com você.';
  const composed = await run({ appointments: [booking], repairs: [written] });
  assert.equal(composed.text, written + handoff);
  assert.equal(composed.diagnostics.adapter_outcome, 'conflict_handoff');
  assert.equal(composed.diagnostics.adapter_message_source, 'gemini');
  assert.match(composed.generations.at(-1).at(-1).text, /"Corte"/);
  // Dado obrigatório ausente no texto do Gemini: vale o template configurado.
  const missingData = await run({ appointments: [booking], repairs: ['Você já tem um horário marcado. A equipe confere.'] });
  assert.equal(missingData.text, 'Você já tem Corte na terça-feira, 29 de setembro, às 10:00. A equipe confere com você.' + handoff);
  assert.equal(missingData.diagnostics.adapter_message_source, 'template_fallback');
  const result = await run({ appointments: [booking], repairs: noGeneration });
  assert.equal(result.text, 'Você já tem Corte na terça-feira, 29 de setembro, às 10:00. A equipe confere com você.' + handoff);
  assert.equal(result.diagnostics.adapter_outcome, 'conflict_handoff');
  assert.deepEqual(result.diagnostics.adapter_trail, ['conflict_existing', 'repair_finish', 'repair_finish']);
  assert.equal(result.diagnostics.adapter_message_source, 'template_fallback');
  const defaults = await run({ appointments: [booking], repairs: noGeneration, settings: { price_rejection_template: priceFallback } });
  assert.equal(defaults.text, 'Vi aqui que você já tem Corte marcado para terça-feira, 29 de setembro, às 10:00. Vou pedir para a equipe conferir esse horário com você por aqui.' + handoff);
});

test('outro destinatário no mesmo WhatsApp não vira conflito do pedido', async () => {
  const result = await run({ appointments: [sameSlot], verdict: { ...withEvidence, existing_acknowledged: false } });
  assert.equal(result.text, tag);
  assert.deepEqual(result.reviews[0].booking.existing_appointments, []);
});

test('após falta o novo registro exige sinal acordado e a marca sinal_exigido é do sistema', async () => {
  const noShow = [past('n1', 'no_show', '2026-10-01T13:00:00Z', { contact_name: name })];
  const asked = await run({ appointments: noShow, verdict: { ...withEvidence, deposit_acknowledged: false } });
  assert.equal(asked.text, repairText);
  assert.deepEqual(asked.diagnostics.adapter_trail, ['deposit_not_acknowledged']);
  assert.equal(asked.reviews[0].booking.deposit_required, true);
  // O adaptador informa quem faltou; o percentual e a forma do sinal são da regra do salão (prompt), não do código.
  assert.match(asked.generations[0][0].text, /FALTAS REGISTRADAS DESTE CONTATO \(dado do sistema\): \["João Victor Santos"\]/);
  assert.match(asked.generations.at(-1).at(-1).text, /exige o sinal que a regra do salão prevê após falta, sem valor em reais/);
  assert.doesNotMatch(JSON.stringify(asked.generations), /50%/);

  const agreed = await run({ appointments: noShow });
  assert.equal(agreed.text, tag.replace(/\]$/, '|sinal_exigido=sim]'));
  assert.equal(agreed.diagnostics.adapter_outcome, 'creation_allowed');

  // Um comparecimento posterior à falta desfaz a exigência, e a marca vinda do modelo é removida.
  const unrelated = await run({ appointments: [past('n2', 'no_show', '2026-10-01T13:00:00Z')] });
  assert.equal(unrelated.text, tag, 'a falta de outra pessoa no mesmo WhatsApp não exige sinal');
  const later = [...noShow, past('c1', 'completed', '2026-10-20T13:00:00Z', { contact_name: name })];
  const cleared = await run({ appointments: later, draft: tag.replace(/\]$/, '|sinal_exigido=sim]') });
  assert.equal(cleared.text, tag);
  assert.equal(cleared.reviews[0].booking.deposit_required, false);
  assert.match(cleared.generations[0][0].text, /FALTAS REGISTRADAS DESTE CONTATO: nenhuma/);
});

// Arte Bronze e Rharo cobram sinal de todos depois da vaga (deposit_after_availability): não têm regra própria para quem faltou.
test('salão que cobra sinal de todos depois da vaga não trava o pedido de quem já faltou', async () => {
  const noShow = [past('n1', 'no_show', '2026-10-01T13:00:00Z', { contact_name: name })];
  const result = await run({ appointments: noShow, verdict: { ...withEvidence, deposit_acknowledged: false },
    settings: { appointment_request: { deposit_after_availability: true }, price_rejection_template: priceFallback } });
  assert.equal(result.text, tag);
  assert.equal(result.diagnostics.adapter_outcome, 'creation_allowed');
  assert.equal(result.reviews[0].booking.deposit_required, false);
  assert.doesNotMatch(result.generations[0][0].text, /FALTAS REGISTRADAS DESTE CONTATO \(dado do sistema\)/);
  assert.match(result.generations[0][0].text, /não fale de falta e não exija sinal por falta/);
  // O revisor recebe a lista vazia: com o nome nela, ele liberava falar da falta que o redator é proibido de citar.
  const reviewed = result.requests.find(item => JSON.stringify(item.body || {}).includes('missed_appointment_names'));
  assert.match(JSON.stringify(reviewed.body), /missed_appointment_names\\*":\s*\[\]/);
});

test('nome só de reserva anterior exige confirmação explícita do cliente', async () => {
  const previous = [past('h9', 'completed', '2026-10-01T13:00:00Z', { contact_name: name })];
  const rejectBooking = body => (body.booking ? { ...okVerdict, allowed: false } : okVerdict);
  const written = 'Da última vez foi no nome ' + name + '. Posso registrar este também?';
  const composed = await run({ evidence: false, appointments: previous, verdict: rejectBooking, repairs: [written] });
  assert.equal(composed.text, written);
  assert.equal(composed.diagnostics.adapter_message_source, 'gemini');
  // Texto do Gemini sem o nome conferido pelo sistema: template configurado.
  const noName = await run({ evidence: false, appointments: previous, verdict: rejectBooking, repairs: ['Posso registrar no mesmo nome de antes?'] });
  assert.equal(noName.text, 'Posso registrar no nome ' + name + '?');
  assert.equal(noName.diagnostics.adapter_message_source, 'template_fallback');
  const asked = await run({ evidence: false, appointments: previous, verdict: { ...okVerdict, allowed: false }, repairs: noGeneration });
  assert.equal(asked.text, 'Posso registrar no nome ' + name + '?');
  assert.equal(asked.diagnostics.adapter_outcome, 'name_confirmation_requested');
  assert.deepEqual(asked.diagnostics.adapter_trail, ['previous_name_unconfirmed', 'repair_finish', 'repair_finish']);
  assert.equal(asked.reviews[0].booking.name_source, 'reserva_anterior');
  assert.deepEqual(asked.reviews[0].name_evidence, [{ id: 'n1', text: name }]);

  for (const evidenceId of ['n1', 'reserva:h9']) {
    const confirmed = await run({ evidence: false, appointments: previous, verdict: { ...okVerdict, evidence_id: evidenceId } });
    assert.equal(confirmed.text, tag);
    assert.equal(confirmed.diagnostics.adapter_outcome, 'creation_allowed');
  }
  // Evidência de outra origem não vale para este nome.
  const mismatch = await run({ evidence: false, appointments: previous, verdict: { ...okVerdict, evidence_id: 'event-old' }, repairs: noGeneration });
  assert.equal(mismatch.text, 'Posso registrar no nome ' + name + '?');
  // Fala do cliente prevalece sobre reserva anterior.
  const spoken = await run({ appointments: previous });
  assert.equal(spoken.reviews[0].booking.name_source, 'fala_do_cliente');
});

test('sem leitura confiável das reservas nenhum registro é liberado, mas respostas informativas seguem', async () => {
  const failed = await run({ appointmentsFail: true });
  assert.equal(failed.text, tpl.processing + handoff);
  assert.equal(failed.diagnostics.adapter_outcome, 'processing_error');
  assert.deepEqual(failed.diagnostics.adapter_trail, ['appointments_unavailable']);
  assert.equal(failed.reviews.length, 0);
  const informative = await run({ appointmentsFail: true, draft: 'Tudo bem? Como posso ajudar?', verdict: okVerdict });
  assert.equal(informative.text, 'Tudo bem? Como posso ajudar?');
  assert.equal(informative.diagnostics.adapter_outcome, 'passed');
});

test('o adaptador recusa escopo de outro tenant, instância ou fase', async () => {
  await assert.rejects(run({ scope: { ...input, tenant_id: 'other' } }), /IC_SALON_ADAPTER_SCOPE_INVALID/);
  await assert.rejects(run({ scope: { ...input, instance: 'outra' } }), /IC_SALON_ADAPTER_SCOPE_INVALID/);
  await assert.rejects(run({ scope: { ...input, tenant_slug: 'outro' } }), /IC_SALON_ADAPTER_SCOPE_INVALID/);
  await assert.rejects(run({ scope: { ...input, noria_engine_phase: 'prepare' } }), /IC_SALON_ADAPTER_SCOPE_INVALID/);
});

// IA-22: as chamadas extras ao Gemini (revisão, auditoria de preço, reparo) contam no orçamento diário do tenant.
test('cada chamada extra ao Gemini reserva o orçamento diário do tenant antes de sair', async () => {
  const result = await run({ withBudget: true });
  const extraModelCalls = result.reviews.length + result.audits.length + result.leftoverChecks.length + result.quickChecks.length + Math.max(0, result.generations.length - 1);
  assert.ok(extraModelCalls > 0, 'o cenário deve gerar chamadas extras');
  const reserves = result.rpcCalls.filter(call => call.name === 'magia_gemini_reserve');
  assert.equal(reserves.length, extraModelCalls, JSON.stringify(result.rpcCalls.map(call => call.name)));
  for (const reserve of reserves) {
    assert.equal(reserve.body.p_tenant_id, tenant);
    assert.equal(reserve.body.p_daily_limit, 100);
    assert.equal(reserve.body.p_scope, undefined, 'sem escopo global: só o orçamento do tenant, sem lease de concorrência aninhada');
    assert.match(reserve.body.p_lease_id, /^ic_salon_extra:/);
  }
});

test('o rascunho refeito para registrar um pedido completo também conta no orçamento diário', async () => {
  const question = 'É a primeira vez dela no salão?';
  const result = await run({ withBudget: true, draft: parts => (parts[0].text.includes('REGISTRO OBRIGATÓRIO') ? tag : question),
    verdict: body => ({ ...withEvidence, skipped_registration: body.draft === question }) });
  assert.equal(result.text, tag);
  assert.equal(result.generations.length, 2);
  const extra = result.reviews.length + result.audits.length + result.leftoverChecks.length + result.quickChecks.length + 1;
  assert.equal(result.rpcCalls.filter(call => call.name === 'magia_gemini_reserve').length, extra);
});

test('orçamento esgotado recusa a chamada extra sem chamar o Gemini e cai no fluxo de falha existente', async () => {
  const result = await run({ withBudget: true, budgetAllowed: false }).catch(error => ({ error }));
  assert.ok(result.error || result.text, 'o fluxo termina por erro do Gemini ou por texto de contingência');
  const extra = result.error ? [] : [...result.reviews, ...result.audits];
  assert.equal(extra.length, 0, 'nenhuma revisão nem auditoria pode ter sido enviada ao Gemini');
});

test('o motor real registra a reserva extra e ela conta só no orçamento do tenant (sem escopo global)', () => {
  const engine = require('node:fs').readFileSync(require('node:path').join(__dirname, 'salon_engine.js'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(engine, /helpers\.setGeminiExtraReservation\(reserveGeminiExtraCall\)/);
  const start = engine.indexOf('async function reserveGeminiExtraCall(');
  // A função termina no primeiro `}` de coluna zero; o que vem depois dela pertence a uma região compartilhada.
  const end = engine.indexOf('\n}\n', start);
  assert.ok(start >= 0 && end > start, 'reserveGeminiExtraCall encontrada no motor');
  const body = engine.slice(start, end + 2);
  assert.match(body, /magia_gemini_reserve/);
  assert.doesNotMatch(body, /p_scope|p_max_concurrent/, 'sem lease de concorrência aninhada');
  assert.match(body, /geminiControlError\(String\(result\?\.reason/, 'recusa falha fechada com o mesmo tipo de erro do motor');
});

// A resposta correta sobre "loiro" virava o texto de preço porque a auditoria truncava em 1.800 tokens.
test('falha técnica do auditor pede para repetir (texto do tenant); preço reprovado continua indo à equipe', async () => {
  const settings = { appointment_request: {}, price_rejection_template: priceFallback,
    price_check_retry_template: 'Não consegui conferir essa informação agora. Pode me mandar sua pergunta de novo, por favor? 😊' };
  for (const auditFail of ['http429', 'timeout', 'truncated', 'invalid_json']) {
    const down = await run({ draft: 'Trabalhamos sim! Mechas loiras a partir de R$ 580,00.', verdict: okVerdict, auditFail, settings,
      repairs: ['Mechas loiras a partir de R$ 580,00.'] });
    assert.equal(down.text, settings.price_check_retry_template, auditFail);
    assert.equal(down.diagnostics.adapter_outcome, 'price_fallback');
  }
  // preço fora do catálogo continua com o texto de preço, não com o pedido para repetir
  const wrong = await run({ draft: 'O corte custa R$ 50,00.', verdict: okVerdict, repairs: noGeneration, settings });
  assert.equal(wrong.text, priceFallback);
  // sem o texto configurado, o comportamento anterior é mantido
  const legacy = await run({ draft: 'O corte custa R$ 140,00.', verdict: okVerdict, auditFail: 'truncated', repairs: ['O corte custa R$ 140,00.'] });
  assert.equal(legacy.text, priceFallback);
});

test('revisão e auditoria de preço pedem limite de saída suficiente para a mensagem inteira', async () => {
  const result = await run({ ...priceQuestion, draft: 'O corte custa R$ 140,00.', verdict: okVerdict, priceReport: [{ kind: 'catalog_price', text: 'O corte custa R$ 140,00.', service_id: 'corte', amount_cents: 14000, price_type: 'fixed' }] });
  const limits = result.requests.filter(item => item.body && item.body.generationConfig && item.body.generationConfig.responseMimeType === 'application/json')
    .map(item => item.body.generationConfig.maxOutputTokens);
  assert.ok(limits.length >= 2, 'revisão e auditoria enviadas');
  for (const limit of limits) assert.ok(limit >= 4000, 'limite ' + limit);
});

// Caso real de 12/11 ("As 10?" virou "vou pedir para a equipe conferir"): o reparo precisa saber o que fazer quando o rascunho deu o pedido por combinado.
test('afirmação de pedido combinado recebe orientação de reparo: agradecer, equipe confirma, pedir o próximo dado', async () => {
  const result = await run({ draft: 'Pedido anotado, tudo certo, já anotei.', verdict: claimAware });
  assert.equal(result.diagnostics.adapter_trail[0], 'claims_booking');
  const repairInstruction = result.generations[1].map(part => part.text).join(' ');
  assert.match(repairInstruction, /Nada foi marcado ainda/);
  assert.match(repairInstruction, /a equipe confirma o horário/);
  assert.match(repairInstruction, /UMA pergunta com o próximo dado que falta/);
  assert.equal(result.text, repairText);
});

// Caso real de 12/11 ("Quero loiro e fazer as unhas da mão"): a IA informou o preço sem ninguém pedir.
test('preço citado sem a pessoa pedir volta para o reparo sem valor; preço pedido passa', async () => {
  const priceText = 'Que escolha linda! O corte custa R$ 140,00.';
  const priceSegment = { kind: 'catalog_price', text: priceText, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' };
  const unrequested = await run({ draft: priceText, verdict: body => ({ ...okVerdict, price_unrequested: body.draft === priceText }), priceReport: message => (message === priceText ? [priceSegment] : undefined) });
  assert.equal(unrequested.diagnostics.adapter_trail[0], 'price_unrequested');
  assert.equal(unrequested.text, repairText);
  const guidance = unrequested.generations[1].map(part => part.text).join(' ');
  assert.match(guidance, /Não cite preço nem valor/);
  assert.doesNotMatch(guidance, /nem duração|três frases/, 'duração e tamanho da resposta são do motor e do prompt');
  const asked = await run({ ...priceQuestion, draft: priceText, verdict: { ...okVerdict, price_unrequested: false }, priceReport: [priceSegment] });
  assert.equal(asked.text, priceText);
  assert.equal(asked.diagnostics.adapter_outcome, 'passed');
  // o schema do revisor exige o campo
  const review = unrequested.requests.find(item => item.body && item.body.generationConfig && item.body.generationConfig.responseSchema
    && item.body.generationConfig.responseSchema.required && item.body.generationConfig.responseSchema.required.includes('claims_availability'));
  assert.ok(review.body.generationConfig.responseSchema.required.includes('price_unrequested'));
});

test('preço oficial sem pedido não passa quando o revisor erra a intenção', async () => {
  const text = 'O corte custa R$ 140,00.';
  const segment = { kind: 'catalog_price', text, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' };
  const result = await run({ currentText: 'Quero fazer corte e unhas da mão.', draft: text,
    verdict: { ...okVerdict, price_unrequested: false }, priceReport: [segment] });
  assert.doesNotMatch(result.text, /R\$\s*140,00/);
});

test('reparo não pode devolver preço que a pessoa não pediu', async () => {
  const text = 'O corte custa R$ 140,00.';
  const segment = { kind: 'catalog_price', text, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' };
  const result = await run({ currentText: 'Quero fazer corte e unhas da mão.', draft: text,
    verdict: { ...okVerdict, price_unrequested: true }, priceReport: [segment], repairs: [text, text] });
  assert.doesNotMatch(result.text, /R\$\s*140,00/);
});

test('pedido de preço precisa ter trecho literal na mensagem atual', async () => {
  const text = 'O corte custa R$ 140,00.';
  const segment = { kind: 'catalog_price', text, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' };
  const result = await run({ currentText: 'Quero fazer o corte.', priceRequestQuote: 'Quanto custa o corte?',
    draft: text, verdict: { ...okVerdict, price_unrequested: false }, priceReport: [segment] });
  assert.doesNotMatch(result.text, /R\$\s*140,00/);
});

test('catálogo com valores exige pedido explícito na mensagem atual', async () => {
  const tag = 'Separei tudo para você: [CATALOGO_COMPLETO_COM_PRECOS]';
  const unrequested = await run({ currentText: 'Me mostra todos os serviços.', draft: tag, verdict: okVerdict });
  assert.doesNotMatch(unrequested.text, /CATALOGO_COMPLETO_COM_PRECOS/);
  const requested = await run({ currentText: 'Me mostra o catálogo completo com preços.',
    priceRequestQuote: 'com preços', draft: tag, verdict: okVerdict });
  assert.equal(requested.text, tag);
});

test('novo serviço não herda a mãe como interlocutora ou destinatária sem confirmação', async () => {
  const motherRequest = { ...otherSlot, id: 'apt-mother', status: 'pending_confirmation',
    title: 'Design de sobrancelha - Louzania Santos', contact_name: 'Louzania Santos',
    metadata: { services: ['Design de sobrancelha'] } };
  const scope = structuredClone(input);
  scope.contactName = name;
  const wrong = 'Adorei a escolha, Louzania! Para qual dia e horário você prefere agendar a sua mão tradicional?';
  const corrected = 'Mão tradicional, que tudo! É para sua mãe, a Louzania, novamente, ou para outra pessoa?';
  const result = await run({ scope, evidence: false, appointments: [motherRequest], currentText: 'Só a mão mesmo, best',
    draft: wrong, repairs: [corrected], verdict: body => ({ ...okVerdict,
      wrong_contact_name: body.draft === wrong, recipient_assumed: body.draft === wrong }) });
  assert.equal(result.text, corrected);
  assert.equal(result.diagnostics.adapter_outcome, 'repaired');
  assert.equal(result.reviews[0].contact_display_name, name);
  assert.equal(result.reviews[0].appointment_recipients[0].nome, 'Louzania Santos');
  assert.deepEqual(result.reviews[0].identity_evidence, []);
  const reviewRequest = result.requests.find(item => item.body?.generationConfig?.responseSchema?.required?.includes('claims_availability'));
  assert.ok(reviewRequest.body.generationConfig.responseSchema.required.includes('wrong_contact_name'));
  assert.ok(reviewRequest.body.generationConfig.responseSchema.required.includes('recipient_assumed'));
});

test('correção para namorada não chama João pelo nome da mãe nem altera pedido antigo', async () => {
  const motherRequest = { ...otherSlot, id: 'apt-mother', status: 'pending_confirmation',
    title: 'Design de sobrancelha - Louzania Santos', contact_name: 'Louzania Santos',
    metadata: { services: ['Design de sobrancelha'] } };
  const scope = structuredClone(input);
  scope.contactName = name;
  const wrong = 'Entendi perfeitamente, Louzania! Qual é o nome completo dela para que eu possa organizar o agendamento?';
  const corrected = 'Ah, entendi! A mão tradicional agora é para sua namorada 💕 Qual é o nome completo dela?';
  const result = await run({ scope, evidence: false, appointments: [motherRequest], currentText: 'Não quero marcar pra minha mãe não! Agora quero pra minha namorada linda',
    draft: wrong, repairs: [corrected], verdict: body => ({ ...okVerdict, wrong_contact_name: body.draft === wrong,
      recipient_assumed: false }) });
  assert.equal(result.text, corrected);
  assert.equal(result.diagnostics.adapter_outcome, 'repaired');
  assert.equal(result.reviews[0].current, 'Não quero marcar pra minha mãe não! Agora quero pra minha namorada linda');
});

// Regressão João/Louzania (2026-11-12): primeira_vez=sim foi gravado sem a pessoa ter respondido.
// A leitura de que o cliente informou é do revisor (first_visit_stated); sem ela o campo sai da tag.
test('primeira_vez só segue na tag quando o revisor confirma que o cliente informou sobre a pessoa atendida', async () => {
  const withVisit = tag.replace('|status=', '|primeira_vez=sim|status=');
  const stripped = tag;
  const unstated = await run({ draft: withVisit, verdict: { ...withEvidence, first_visit_stated: false } });
  assert.equal(unstated.text, stripped);
  assert.equal(unstated.diagnostics.adapter_outcome, 'creation_allowed');
  assert.equal(unstated.reviews[0].booking.first_visit, 'sim');
  const reviewRequest = unstated.requests.find(item => item.body?.generationConfig?.responseSchema?.required?.includes('claims_availability'));
  assert.ok(reviewRequest.body.generationConfig.responseSchema.required.includes('first_visit_stated'));

  // Campo ausente na resposta do revisor falha fechado: o dado não é gravado.
  const missing = await run({ draft: withVisit, verdict: withEvidence });
  assert.equal(missing.text, stripped);

  const stated = await run({ draft: withVisit, verdict: { ...withEvidence, first_visit_stated: true } });
  assert.equal(stated.text, withVisit);

  // Sem o campo na tag nada muda e o contexto do revisor não ganha chave extra.
  const none = await run({ draft: tag, verdict: withEvidence });
  assert.equal(none.text, tag);
  assert.equal('first_visit' in none.reviews[0].booking, false);

  // Atualização de pedido também não carrega primeira_vez sem confirmação.
  const update = await run({ draft: 'Pronto, ajustei. [ACAO: ATUALIZAR_PEDIDO|pedido=apt-p|hora=11:00|primeira_vez=sim]', verdict: okVerdict });
  assert.doesNotMatch(update.text, /primeira_vez/);
  assert.match(update.text, /ATUALIZAR_PEDIDO/);
});

test('texto sem número não afirma preço: não depende do auditor (regressão "Oiee" → "manda de novo")', async () => {
  const settings = { appointment_request: {}, price_rejection_template: priceFallback,
    price_check_retry_template: 'Não consegui conferir essa informação agora. Pode me mandar sua pergunta de novo, por favor? 😊' };
  for (const draft of ['Qual é o seu nome completo com sobrenome? ✨', 'Oi! Sou nova na equipe do salão. Como posso te ajudar hoje?']) {
    const result = await run({ draft, verdict: okVerdict, auditFail: 'invalid_json', settings });
    assert.equal(result.text, draft);
    assert.equal(result.diagnostics.adapter_outcome, 'passed');
    assert.deepEqual(result.audits, []);
  }
});

test('números que não são valor (hora, data, duração, nome do serviço) não dependem do auditor; cifra continua auditada (regressão Arte Bronze 06/12)', async () => {
  const settings = { appointment_request: {}, price_rejection_template: priceFallback,
    price_check_retry_template: 'Não consegui conferir essa informação agora. Pode me mandar sua pergunta de novo, por favor? 😊' };
  const free = 'Perfeito! Corte amanhã, segunda (07/12), às 9h ou às 9, 09:00, dura 1h30 (15 minutos de preparo), sinal de 30%, em até 2x, a partir de 14 anos. ✨';
  const passed = await run({ draft: free, verdict: okVerdict, auditFail: 'invalid_json', settings });
  assert.equal(passed.text, free);
  assert.equal(passed.diagnostics.adapter_outcome, 'passed');
  assert.deepEqual(passed.audits, []);
  for (const draft of ['O corte fica 140 e dura 1h30.', 'O corte custa R$ 140,00 às 9h.', 'São 140 reais.']) {
    const audited = await run({ draft, verdict: okVerdict, auditFail: 'invalid_json', settings });
    assert.deepEqual(audited.audits, [draft]);
    assert.notEqual(audited.text, draft);
  }

  const { hasPriceCandidate, officialServices } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  const services = officialServices([
    { tenant_id: 'tenant-x', active: true, external_id: 'maquina_360', name: 'Máquina 360', price: 110, metadata: { price_type: 'fixed' } },
    { tenant_id: 'tenant-x', active: true, external_id: 'combo_360', name: 'Combo Chora Boy 360', price: 135, metadata: { price_type: 'fixed' } },
  ]);
  assert.equal(hasPriceCandidate('Qual dia você prefere para a sua sessão na Máquina 360? ✨', services), false);
  assert.equal(hasPriceCandidate('O COMBO CHORA BOY 360 e a maquina 360 duram 1h30.', services), false);
  // Número solto que não é do nome nem de hora/data/duração ainda vai ao auditor, assim como cifra junto do nome.
  assert.equal(hasPriceCandidate('A 360 fica 110.', services), true);
  assert.equal(hasPriceCandidate('A Máquina 360 sai por R$ 110,00.', services), true);
  assert.equal(hasPriceCandidate('Máquina 360 por 110 reais.', services), true);
  // O código de um link tem algarismos e não é valor (Gemini real 09/12: sinal de 30% + link do vídeo terminou no aviso da equipe).
  const video = 'https://www.instagram.com/reel/DX9hJyTB5aY/';
  assert.equal(hasPriceCandidate('O sinal do Combo Chora Boy é de 30% do valor.\n' + video, services), false);
  // Um valor fora do link continua indo ao auditor, com ou sem cifra.
  assert.equal(hasPriceCandidate('O combo fica 135. ' + video, services), true);
  assert.equal(hasPriceCandidate(video + '\nO combo fica 135.', services), true);
  assert.equal(hasPriceCandidate('O combo custa R$ 135,00 ' + video, services), true);
});

test('relatório do auditor que difere só em espaços ou seletor de emoji reconstrói o texto', async () => {
  const draft = 'O corte custa R$ 140,00.\n\nAté breve ✨️';
  const report = [{ kind: 'catalog_price', text: 'O corte custa R$ 140,00.', service_id: 'corte', amount_cents: 14000, price_type: 'fixed' },
    { kind: 'non_price', text: ' Até breve ✨' }];
  const result = await run({ ...priceQuestion, draft, verdict: okVerdict, priceReport: report });
  assert.equal(result.text, draft);
  assert.equal(result.diagnostics.adapter_outcome, 'passed');
});

test('preço reprovado: antes da frase fixa de preço, tenta uma resposta sem valor nenhum', async () => {
  const draft = 'O corte custa R$ 50,00. Para qual dia você quer?';
  const noPrice = 'Fazemos sim! Para qual dia você quer marcar?';
  const repairs = (parts) => (parts.some(part => /Não cite nenhum valor/.test(part.text)) ? noPrice : draft);
  // Caso real: o auditor leu "Mão" como pedido de preço e reprovou o valor; a pessoa recebia só a frase fixa de preço.
  const result = await run({ draft, verdict: okVerdict, currentText: 'Quero cortar o cabelo', priceRequestQuote: 'Quero cortar o cabelo', repairs,
    priceReport: (message) => (/\d/.test(message) ? [{ kind: 'reject', text: message }] : [{ kind: 'non_price', text: message }]) });
  assert.equal(result.text, noPrice);
  assert.notEqual(result.text, priceFallback);
});

test('"retirei" sem ação de cancelamento é reparado; com a ação de cancelar, passa (regressão Gemini real)', async () => {
  const claim = 'Prontinho, retirei tudo por aqui, fique tranquila.';
  const fixed = 'De qual pedido você quer desistir, do seu ou do de outra pessoa?';
  const verdict = body => ({ ...okVerdict, claims_cancellation: body.draft === claim || /retirei/.test(body.draft || '') });
  const repaired = await run({ draft: claim, currentText: 'cancela tudo', verdict, repairs: [fixed] });
  assert.equal(repaired.text, fixed);
  assert.equal(repaired.diagnostics.adapter_trail[0], 'claims_cancellation');
  const withAction = 'Tudo bem, retirei o pedido da Ana. [ACAO: CANCELAR_PEDIDO|pedido=p1|nome=Ana Souza]';
  const allowed = await run({ draft: withAction, currentText: 'não quero mais o da Ana', verdict });
  assert.equal(allowed.text, withAction);
});

test('chave Pix, CNPJ ou contato nunca saem da IA (regressão Gemini real: CNPJ inventado)', async () => {
  const invented = 'A chave Pix do salão é o CNPJ 45.678.901/0001-23. ✨';
  const fixed = 'A equipe te envia os dados do Pix por aqui quando for preciso, tá bem?';
  const verdict = body => ({ ...okVerdict, shares_payment_or_contact: body.draft === invented });
  const result = await run({ draft: invented, currentText: 'me passa o pix', verdict, repairs: [fixed] });
  assert.equal(result.text, fixed);
  assert.equal(result.diagnostics.adapter_trail[0], 'shares_payment_or_contact');
  const stubborn = await run({ draft: invented, currentText: 'me passa o pix', verdict, repairs: [invented] });
  assert.notEqual(stubborn.text, invented);
});

// Gemini real 24/12, Arte Bronze: depois de "Quanto tá a 360?", "E a express?" teve três rascunhos certos reprovados e foi para a equipe.
test('trocar só o serviço logo depois de perguntar preço ("E a express?") é pedido de preço, para o revisor e para o auditor', async () => {
  const { auditPrompt } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  assert.match(auditPrompt, /troca só o serviço/);
  const result = await run({ draft: 'Como posso ajudar?', verdict: okVerdict });
  const rules = result.requests.find(r => r.body?.system_instruction?.parts?.[0]?.text?.startsWith('Valide a resposta do salão'))
    .body.system_instruction.parts[0].text;
  assert.match(rules.slice(rules.indexOf('Em price_request_quote')), /troca só o serviço/);
});

// Gemini real 24/12, I&C: "Me explica como funciona a progressiva?" citava o valor nas três reescritas, porque a orientação
// deixava "ficar" o preço do serviço que a pessoa pediu.
test('ninguém perguntou preço: a reescrita manda tirar todo valor, sem exceção para o serviço citado', async () => {
  const draft = 'O corte leva uma hora e custa R$ 140,00.';
  const segment = { kind: 'catalog_price', text: draft, service_id: 'corte', amount_cents: 14000, price_type: 'fixed', contextual_match: false };
  const result = await run({ draft, currentText: 'Me explica como é o corte?', verdict: okVerdict,
    priceReport: message => (message === draft ? [segment] : undefined) });
  assert.equal(result.diagnostics.adapter_trail[0], 'price_unrequested');
  const guidance = result.generations[1].map(part => part.text).join(' ');
  assert.match(guidance, /não perguntou preço nesta mensagem/);
  assert.doesNotMatch(guidance, /que ela pediu na mensagem atual pode ficar/);
});

// Gemini real 24/12, I&C, mesma pergunta: o rascunho caiu por estilo, a reescrita citou o valor e a tentativa seguinte, sem saber
// do preço, repetiu o valor. A pessoa foi para a equipe.
test('reescrita reprovada por preço não pedido: a tentativa seguinte sabe que precisa tirar o valor', async () => {
  const draft = 'Bem-vinda! O corte leva uma hora.';
  const priced = 'O corte leva uma hora e custa R$ 140,00.';
  const clean = 'O corte leva uma hora. Quer que eu explique mais?';
  const segment = { kind: 'catalog_price', text: priced, service_id: 'corte', amount_cents: 14000, price_type: 'fixed', contextual_match: false };
  const repairs = parts => (/não perguntou preço nesta mensagem/.test(parts.at(-1).text) ? clean : priced);
  const priceReport = message => (message === priced ? [segment] : undefined);
  const byAuditor = await run({ draft, currentText: 'Me explica como é o corte?', repairs, priceReport,
    verdict: body => ({ ...okVerdict, style_violation: body.draft === draft }) });
  assert.equal(byAuditor.text, clean);
  assert.deepEqual(byAuditor.diagnostics.adapter_trail.slice(0, 2), ['style_violation', 'repair_price_unrequested']);
  const byReviewer = await run({ draft, currentText: 'Me explica como é o corte?', repairs, priceReport,
    verdict: body => ({ ...okVerdict, style_violation: body.draft === draft, price_unrequested: body.draft === priced }) });
  assert.equal(byReviewer.text, clean);
});

test('auditor de preço: pergunta curta ("Quanto custa?") vale como pedido do serviço em discussão (regressão Gemini real)', () => {
  const { auditPrompt } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  assert.match(auditPrompt, /pergunta curta de preço sem nome de serviço/);
  assert.match(auditPrompt, /serviço que está sendo discutido no diálogo recente/);
});

test('"Quanto custa?": auditor erra, revisor prova com o trecho literal e o preço oficial sai; sem trecho continua barrado', async () => {
  const priceText = 'O corte custa R$ 140,00.';
  const segment = { kind: 'catalog_price', text: priceText, service_id: 'corte', amount_cents: 14000, price_type: 'fixed', contextual_match: true };
  const proven = await run({ draft: priceText, currentText: 'Quanto custa?', priceRequestQuote: '', priceReport: [segment],
    verdict: { ...okVerdict, price_request_quote: 'Quanto custa?' } });
  assert.equal(proven.text, priceText);
  assert.equal(proven.diagnostics.adapter_outcome, 'passed');
  // Trecho que não está na mensagem atual não prova nada.
  const invented = await run({ draft: priceText, currentText: 'Quero cortar', priceRequestQuote: '', priceReport: [segment],
    verdict: { ...okVerdict, price_request_quote: 'quanto custa' }, repairs: noGeneration });
  assert.notEqual(invented.text, priceText);
});

test('revisor: relatar que a equipe recebeu o pedido pendente e ainda confirma não é registro indevido (regressão "tá confirmado né?")', async () => {
  const pending = [{ id: 'p1', status: 'pending_confirmation', title: 'Corte - Maria', contact_name: 'Maria Souza', starts_at: '2099-09-29T13:00:00Z',
    created_at: '2026-11-01T10:00:00Z', metadata: { services: ['Corte'] } }];
  const result = await run({ draft: 'A equipe já recebeu seu pedido e confirma o horário por aqui.', currentText: 'tá confirmado né?', verdict: okVerdict, appointments: pending });
  const system = JSON.stringify(result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'))?.body?.system_instruction || '');
  assert.match(system, /relato de status, não afirmação de registro/);
  assert.ok(result.reviews[0].appointment_recipients.some(item => item.status === 'pending_confirmation'));
});

test('pedido de avaliação aparece como avaliação para a IA, igual à mensagem do motor', async () => {
  const pending = extra => [{ id: 'p1', status: 'pending_confirmation', title: 'Mechas - Maria', contact_name: 'Maria Souza', starts_at: '2099-09-29T13:00:00Z',
    created_at: '2026-11-01T10:00:00Z', metadata: { services: ['Mechas'], ...extra } }];
  const seen = async extra => {
    const result = await run({ draft: 'A equipe já recebeu seu pedido e confirma o horário por aqui.', currentText: 'tá confirmado né?',
      verdict: okVerdict, appointments: pending(extra) });
    return JSON.stringify(result.reviews[0].appointment_recipients);
  };
  assert.match(await seen({ evaluation_visit: true }), /Avaliação de Mechas/);
  assert.doesNotMatch(await seen({}), /Avaliação/);
});

test('nome completado do pedido pendente segue ao motor, não vira "pedido repetido" (regressão Gemini real)', async () => {
  const partial = { id: 'p-joao', status: 'pending_confirmation', title: 'Corte - João Victor', contact_name: 'João Victor', starts_at: '2099-09-29T13:00:00Z',
    created_at: '2026-11-01T10:00:00Z', metadata: { services: ['Corte'] } };
  const result = await run({ appointments: [partial], verdict: { ...withEvidence, existing_acknowledged: false } });
  assert.equal(result.diagnostics.adapter_outcome, 'creation_allowed', JSON.stringify(result.diagnostics.adapter_trail));
  // Mesmo nome gravado: continua sendo repetição, sem nova ação.
  const same = await run({ appointments: [{ ...partial, contact_name: name }] });
  assert.notEqual(same.diagnostics.adapter_outcome, 'creation_allowed');
});

test('corte do convite nunca deixa a frase pela metade (regressão Gemini real: "Não fazemos unha de gel, mas")', async () => {
  const draft = 'Não fazemos unha de gel, mas temos a mão tradicional. Quer marcar?';
  const half = await run({ draft, currentText: 'vocês fazem unha de gel?', verdict: { ...okVerdict, remove_suffix: 'temos a mão tradicional. Quer marcar?' } });
  assert.equal(half.text, draft, 'o que sobraria não termina como frase: mantém a resposta inteira');
  const whole = await run({ draft, currentText: 'vocês fazem unha de gel?', verdict: { ...okVerdict, remove_suffix: 'Quer marcar?' } });
  assert.equal(whole.text, 'Não fazemos unha de gel, mas temos a mão tradicional.');
});

// Gemini real (04/12): o flash-lite repetia nas reescritas o que o revisor tinha reprovado (recusa sem base, preço de outro
// serviço). A reescrita após reprovação vai para o modelo do revisor; o rascunho, o auditor de preço e as mensagens pontuais
// do agendamento (pedir nome, avisar conflito) seguem no modelo do atendimento, para não deixar os turnos comuns mais lentos.
test('review_model: reescrita após reprovação usa o modelo do revisor; rascunho e mensagens pontuais seguem no modelo do atendimento', async () => {
  const settings = { appointment_request: {}, price_rejection_template: priceFallback, review_model: 'gemini-3.6-flash' };
  const model = request => /\/models\/([^:/?]+):/.exec(request.url)[1];
  const writers = result => result.requests.filter(request => String(request.url).includes('generativelanguage'))
    .filter(request => !/Valide a resposta|Você é um auditor/.test(JSON.stringify(request.body?.system_instruction || '')));
  const draft = 'Seja bem-vinda! Qual horário você prefere para o corte?';
  const verdict = body => ({ ...okVerdict, style_violation: body.draft === draft });
  const repaired = await run({ draft, verdict, settings });
  assert.equal(repaired.text, repairText);
  assert.deepEqual(writers(repaired).map(model), ['gemini-test', 'gemini-3.6-flash']);
  // Gemini real (04/12): com o limite do motor (até 700 tokens) e o raciocínio padrão, o 3.6 parava em MAX_TOKENS.
  const rewriteConfig = writers(repaired)[1].body.generationConfig;
  assert.ok(rewriteConfig.maxOutputTokens >= 2048, JSON.stringify(rewriteConfig));
  assert.deepEqual(rewriteConfig.thinkingConfig, { thinkingLevel: 'low' });
  // Sem review_model, a reescrita fica no modelo do atendimento, como antes.
  const plain = await run({ draft, verdict, settings: { appointment_request: {}, price_rejection_template: priceFallback } });
  assert.deepEqual(writers(plain).map(model), ['gemini-test', 'gemini-test']);
  // Pedido do nome completo (mensagem pontual do agendamento) fica no modelo do atendimento.
  const asked = await run({ evidence: false, draft: tag, verdict: okVerdict, settings, repairs: ['Qual é o seu nome completo?'] });
  assert.equal(asked.diagnostics.adapter_outcome, 'name_requested', JSON.stringify(asked.diagnostics));
  assert.ok(writers(asked).every(request => model(request) === 'gemini-test'), JSON.stringify(writers(asked).map(model)));
});

test('review_model do salão: o revisor usa o modelo configurado; resposta e auditor de preço seguem no modelo do atendimento', async () => {
  const base = { appointment_request: {}, price_rejection_template: priceFallback };
  const priceText = 'O corte custa R$ 140,00.';
  const segment = { kind: 'catalog_price', text: priceText, service_id: 'corte', amount_cents: 14000, price_type: 'fixed', contextual_match: true };
  const judged = await run({ ...priceQuestion, draft: priceText, verdict: okVerdict, priceReport: [segment], settings: { ...base, review_model: 'gemini-flash-latest' } });
  const models = judged.requests.filter(r => String(r.url).includes('generativelanguage')).map(r => ({
    model: /\/models\/([^:/?]+):/.exec(r.url)[1], kind: JSON.stringify(r.body?.system_instruction || '').slice(0, 40), timeout: r.timeout }));
  const reviewer = models.filter(m => m.kind.includes('Valide a resposta'));
  const auditor = models.filter(m => m.kind.includes('Você é um auditor'));
  assert.ok(reviewer.length && reviewer.every(m => m.model === 'gemini-flash-latest' && m.timeout >= 25000), JSON.stringify(models));
  // O auditor de preço fica no modelo do atendimento (no Flash juntava valores e reprovava preço oficial).
  assert.ok(auditor.length && auditor.every(m => m.model === 'gemini-test'), JSON.stringify(models));
  // Sem configuração: tudo no modelo do atendimento, como antes.
  const plain = await run({ ...priceQuestion, draft: priceText, verdict: okVerdict, priceReport: [segment], settings: base });
  assert.ok(plain.requests.filter(r => String(r.url).includes('generativelanguage')).every(r => r.url.includes('/models/gemini-test:')));
  // Valor inválido é ignorado (nunca vira parte da URL).
  const bad = await run({ ...priceQuestion, draft: priceText, verdict: okVerdict, priceReport: [segment], settings: { ...base, review_model: '../x?key=1' } });
  assert.ok(bad.requests.filter(r => String(r.url).includes('generativelanguage')).every(r => r.url.includes('/models/gemini-test:')));
});

test('review_model do salão: as revisões do turno dividem 40 s e o nó termina antes do limite de 60 s do n8n (regressões 02/12 e 03/12)', async () => {
  // O revisor com Flash pensa antes de responder; em mensagens complexas passava de 25 s, o turno inteiro falhava e a fila
  // refazia tudo depois de 30 s, 60 s... Mas o n8n encerra o nó de código aos 60 s ("Task execution timed out after 60
  // seconds", execução 701346 do Salon em 03/12): sem evento de erro, o turno fica preso até a concessão da fila vencer.
  // Por isso todas as revisões do turno somam no máximo 40 s desde o início do nó, com folga para auditoria, envio e gravação.
  const settings = { appointment_request: {}, price_rejection_template: priceFallback, review_model: 'gemini-3.6-flash' };
  const isReview = options => String(options.body?.system_instruction?.parts?.[0]?.text || '').startsWith('Valide a resposta do salão');
  // Toda revisão reprova o estilo: revisão do rascunho e das duas reescritas, 3 revisões no mesmo turno.
  const scenario = {
    draft: 'Seja muito bem-vinda! Qual horário você prefere para o corte?', settings,
    verdict: () => ({ ...okVerdict, style_violation: true }),
    repairs: ['Seja bem-vinda de novo! Qual horário?', 'Bem-vinda! Qual horário?'],
  };
  const reviewTimeouts = async (stepMs) => {
    const realNow = Date.now;
    let clock = realNow.call(Date);
    Date.now = () => clock;
    const seen = [];
    try {
      const result = await run({ ...scenario, onRequest: options => {
        if (!isReview(options)) return;
        assert.ok(options.url.includes('/models/gemini-3.6-flash:'), options.url);
        seen.push(options.timeout);
        clock += stepMs; // a revisão "demora" stepMs no relógio do turno
      } });
      assert.equal(result.diagnostics.adapter_outcome, 'review_handoff', JSON.stringify(result.diagnostics.adapter_trail));
    } finally {
      Date.now = realNow;
    }
    return seen;
  };
  // Revisões rápidas: cada uma pode esperar até 40 s.
  assert.deepEqual(await reviewTimeouts(0), [40000, 40000, 40000]);
  // Revisões lentas (15 s cada, como em produção às 13h de 03/12): cada uma só recebe o que sobra dos 40 s do turno.
  assert.deepEqual(await reviewTimeouts(15000), [40000, 25000, 10000]);
});

test('boas-vindas ou nome do salão na resposta são reescritos (regressão Gemini real: "Seja muito bem-vinda ao I&C Salon!")', async () => {
  const welcome = 'Oi! Seja muito bem-vinda ao I&C Salon! Como posso ajudar você hoje? ✨';
  const fixed = 'Oi! Acabei de chegar na equipe. Como posso ajudar você hoje? ✨';
  const verdict = body => ({ ...okVerdict, style_violation: body.draft === welcome });
  const settings = { appointment_request: {}, price_rejection_template: priceFallback, business_facts: { name: 'I&C Salon' } };
  const result = await run({ draft: welcome, currentText: 'oi', verdict, repairs: [fixed], settings });
  assert.equal(result.text, fixed);
  assert.equal(result.diagnostics.adapter_trail[0], 'style_violation');
  assert.equal(result.reviews[0].business_name, 'I&C Salon', 'o revisor recebe o nome do salão do cadastro');
  // Reparo que insiste nas boas-vindas também é reprovado.
  const stubborn = await run({ draft: welcome, currentText: 'oi', verdict, repairs: [welcome], settings });
  assert.notEqual(stubborn.text, welcome);
});

test('instrução do adaptador não contradiz o cancelamento do motor: a desistência de pedido pendente fica só no motor', async () => {
  const pending = [{ id: 'p1', status: 'pending_confirmation', title: 'Corte - Maria', contact_name: 'Maria Souza', starts_at: '2099-09-29T13:00:00Z',
    created_at: '2026-11-01T10:00:00Z', metadata: { services: ['Corte'] } }];
  const result = await run({ draft: 'Posso ajudar?', verdict: okVerdict, appointments: pending });
  const sent = result.generations[0].map(part => part.text).join('\n');
  assert.doesNotMatch(sent, /somente para alterar ou cancelar uma reserva existente/);
  assert.doesNotMatch(sent, /CANCELAR_PEDIDO|HUMANO_SOLICITADO/);
  assert.match(sent, /RESERVAS FUTURAS DESTE CONTATO[^\n]*"Maria Souza"/);
});

test('"retirei" sem a marcação: a IA refaz uma vez com a marcação de cancelamento e o motor recebe a ação (regressão Gemini real)', async () => {
  const claim = 'Tudo bem, retirei o pedido da sua mãe. 🌸';
  const withTag = 'Tudo bem, retirei o pedido da sua mãe. 🌸 [ACAO: CANCELAR_PEDIDO|pedido=p1|nome=Louzania Santos]';
  const verdict = body => ({ ...okVerdict, claims_cancellation: /retirei/.test(body.draft || '') });
  // O rascunho principal vem sem tag; a segunda tentativa do modelo principal (com a instrução de cancelamento) traz a tag.
  const repairs = parts => (parts.some(p => /CANCELAMENTO OBRIGATÓRIO/.test(p.text || '')) ? withTag : 'De qual pedido você quer desistir?');
  const result = await run({ draft: claim, currentText: 'Não quero mais marcar pra minha mãe', verdict, repairs });
  assert.equal(result.text, withTag);
  assert.equal(result.diagnostics.adapter_outcome, 'cancel_tag_recovered');
  // Se a segunda tentativa também vier sem tag, segue a proteção: pergunta, sem afirmar cancelamento.
  const noTag = await run({ draft: claim, currentText: 'Não quero mais marcar pra minha mãe', verdict, repairs: () => 'De qual pedido você quer desistir?' });
  assert.equal(noTag.text, 'De qual pedido você quer desistir?');
});

test('revisor: encaminhar mudança de pedido à equipe com [HUMANO_SOLICITADO] é permitido', async () => {
  const result = await run({ draft: 'Posso ajudar?', verdict: okVerdict });
  const system = JSON.stringify(result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'))?.body?.system_instruction || '');
  assert.match(system, /contém \[HUMANO_SOLICITADO\]/);
});

test('resposta com a tag de cancelar: "retirei" passa mesmo com o revisor reprovando no geral; o motor confere o pedido (regressão Gemini real)', async () => {
  const draft = 'Tudo bem, retirei o pedido da Ana Julia. [ACAO: CANCELAR_PEDIDO|pedido=p2|nome=Ana Julia Souza]';
  const result = await run({ draft, currentText: 'Desisto do da Ana Julia', verdict: { ...okVerdict, allowed: false, claims_cancellation: true } });
  assert.equal(result.text, draft);
  const system = JSON.stringify(result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'))?.body?.system_instruction || '');
  assert.match(system, /contém a tag CANCELAR_PEDIDO/);
  // As checagens específicas continuam valendo na resposta de cancelamento.
  const leaking = await run({ draft: 'Retirei o pedido. A chave Pix é 123. [ACAO: CANCELAR_PEDIDO|pedido=p2|nome=Ana Julia Souza]', currentText: 'Desisto',
    verdict: { ...okVerdict, allowed: false, shares_payment_or_contact: true }, repairs: ['De qual pedido você quer desistir?'] });
  assert.doesNotMatch(leaking.text, /Pix/);
});

test('revisor de estilo: profissional não pedido e data em formato técnico também são reescritos', async () => {
  const result = await run({ draft: 'Posso ajudar?', verdict: okVerdict });
  const system = JSON.stringify(result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'))?.body?.system_instruction || '');
  assert.match(system, /citar um profissional pelo nome/);
  // Gemini real 06/12 (Arte Bronze): "Eu sou a Thaís" (persona do prompt) virou "Sou a nova assistente" na correção.
  assert.match(system, /apresentar-se com o nome que salon_rules dá à própria atendente não é citar profissional/);
  assert.match(system, /data em formato técnico/);
});

test('sobrenome do pedido pendente passa mesmo com o revisor reprovando no geral (regressão Gemini real com Flash)', async () => {
  const partial = { id: 'p-joao', status: 'pending_confirmation', title: 'Corte - João Victor', contact_name: 'João Victor', starts_at: '2099-09-29T13:00:00Z',
    created_at: '2026-11-01T10:00:00Z', metadata: { services: ['Corte'] } };
  const result = await run({ appointments: [partial], verdict: { ...okVerdict, allowed: false, evidence_id: '' } });
  assert.equal(result.diagnostics.adapter_outcome, 'creation_allowed', JSON.stringify(result.diagnostics.adapter_trail));
  // Sem a prova literal do nome na fala da pessoa, continua barrado.
  const unproven = await run({ appointments: [partial], evidence: false, verdict: { ...okVerdict, allowed: false } , repairs: ['Qual é o seu nome completo?'] });
  assert.notEqual(unproven.diagnostics.adapter_outcome, 'creation_allowed');
});

test('afirmação de cancelamento sem tag vai para a nova tentativa com a tag, mesmo se o revisor também marcar registro', async () => {
  const claim = 'Retirei o pedido da Ana Julia e o da Louzania continua.';
  const withTag = claim + ' [ACAO: CANCELAR_PEDIDO|pedido=p2|nome=Ana Julia Souza]';
  const verdict = body => ({ ...okVerdict, claims_cancellation: /Retirei/.test(body.draft || ''), claims_registration: /Retirei/.test(body.draft || '') });
  const repairs = parts => (parts.some(p => /CANCELAMENTO OBRIGATÓRIO/.test(p.text || '')) ? withTag : 'De qual pedido você quer desistir?');
  const result = await run({ draft: claim, currentText: 'Desisto do da Ana Julia', verdict, repairs });
  assert.equal(result.diagnostics.adapter_outcome, 'cancel_tag_recovered');
});

test('duas tags numa mudança de horário: a reescrita é orientada a passar a mudança para a equipe', async () => {
  const draft = 'Ok [ACAO: CANCELAR_PEDIDO|pedido=p1|nome=Marta Souza] [ACAO: CRIAR_AGENDAMENTO|nome=Marta Souza|servicos=Corte|data=2099-09-29|hora=15:00|status=pending_confirmation]';
  const result = await run({ draft, currentText: 'na verdade quero às 15', verdict: okVerdict, repairs: ['Um responsável vai ajustar com você por aqui. [HUMANO_SOLICITADO]'] });
  const guidance = result.generations.at(-1).map(p => p.text).join(' ');
  assert.match(guidance, /um responsável vai ajustar com ela por aqui/);
});

// Caso real de 03/12 (I&C Salon, Maria Luiza): o reparo de preço não pedido escreveu "A equipe precisa verificar essa oferta de
// pacote para você por aqui." sem passar a conversa para a equipe. Ninguém foi avisado e o "Ok" seguinte da cliente virou outro turno.
test('reparo que deixa a resposta para a equipe passa a conversa para a equipe (regressão "Ok" respondido)', async () => {
  const priceText = 'O pacote sai por R$ 140,00.';
  const deferral = 'A equipe precisa verificar essa oferta de pacote para você por aqui.';
  const verdict = body => ({ ...okVerdict, price_unrequested: body.draft === priceText, defers_to_team: body.draft === deferral });
  const result = await run({ currentText: 'Vi a promoção do pacote, como funciona?', draft: priceText, verdict, repairs: [deferral] });
  assert.equal(result.text, deferral + handoff);
  assert.deepEqual(result.diagnostics.adapter_trail, ['price_unrequested', 'team_deferral_handoff']);
  // Reparo comum, sem deixar nada para a equipe, segue sem transferência.
  const plain = await run({ currentText: 'Vi a promoção do pacote, como funciona?', draft: priceText, verdict, repairs: [repairText] });
  assert.equal(plain.text, repairText);
});

test('resposta aprovada que deixa a pergunta para a equipe passa a conversa; confirmar o horário do pedido não passa', async () => {
  const deferral = 'A equipe vai verificar o desconto para os dois serviços e responde você por aqui.';
  const result = await run({ currentText: 'Tem desconto pra quem faz os dois?', draft: deferral,
    verdict: body => ({ ...okVerdict, defers_to_team: body.draft === deferral }) });
  assert.equal(result.text, deferral + handoff);
  assert.equal(result.diagnostics.adapter_outcome, 'team_deferral_handoff');
  assert.equal(result.generations.length, 1, 'aviso claro: só acrescenta a transferência, sem nova geração');
  // Aviso confuso ("eu te retorno"): a reescrita escreve o aviso de passagem para a equipe e a transferência continua.
  const vague = 'Vou ver isso e já te retorno!';
  const clear = 'Passei sua conversa para a equipe, que vai responder sobre o desconto por aqui.';
  const unclear = await run({ currentText: 'Tem desconto pra quem faz os dois?', draft: vague, repairs: [clear],
    verdict: body => ({ ...okVerdict, defers_to_team: body.draft === vague, handoff_notice_clear: body.draft !== vague }) });
  assert.equal(unclear.text, clear + handoff);
  assert.equal(unclear.diagnostics.adapter_trail[0], 'team_deferral_unclear');
  assert.match(unclear.generations.at(-1).map(p => p.text).join(' '), /passou a conversa para a equipe/);
  // Confirmação de rotina do horário do pedido em coleta é a regra do salão, não transferência.
  const routine = 'Obrigado! A equipe confirma o horário por aqui. Qual é o seu nome completo?';
  const kept = await run({ currentText: 'Pode ser sábado às 10', draft: routine, verdict: okVerdict });
  assert.equal(kept.text, routine);
  assert.equal(kept.diagnostics.adapter_outcome, 'passed');
  const review = kept.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body;
  const system = review.system_instruction.parts[0].text;
  assert.match(system, /Em defers_to_team use true/);
  assert.match(system, /só vai confirmar o horário ou o encaixe/);
  assert.match(system, /Em handoff_notice_clear/);
  for (const field of ['defers_to_team', 'handoff_notice_clear']) {
    assert.ok(review.generationConfig.responseSchema.required.includes(field), field);
    assert.equal(review.generationConfig.responseSchema.properties[field].type, 'BOOLEAN');
  }
});

// Caso real de 03/12 (I&C Salon, Pricila, com horário marcado): a IA passou para a equipe, mas se apresentou e não disse que a
// equipe responderia por aqui.
test('aviso de passagem para a equipe sem clareza é reescrito e a conversa continua indo para a equipe', async () => {
  const weak = 'Boa tarde! Sou a integrante mais nova da equipe e estou aqui para ajudar. [HUMANO_SOLICITADO]';
  const clear = 'Boa tarde! Passei sua conversa para a equipe, que vai responder por aqui sobre adiantar o seu horário de sábado.';
  const verdict = body => ({ ...okVerdict, handoff_notice_clear: body.draft !== weak });
  const currentText = 'Oii boa tarde\n\nEstou com horário marcado para sábado\n\nConsegue me adiantar para amanhã?';
  const result = await run({ currentText, draft: weak, verdict, repairs: [clear] });
  assert.equal(result.text, clear + handoff);
  assert.equal(result.diagnostics.adapter_trail[0], 'handoff_notice_unclear');
  const guidance = result.generations.at(-1).map(p => p.text).join(' ');
  assert.match(guidance, /passou a conversa para a equipe/);
  assert.match(guidance, /não se apresente/);
  const system = result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body.system_instruction.parts[0].text;
  assert.match(system, /sou a integrante mais nova da equipe/);
  // O reparo é revisado já com a transferência, para o revisor conferir o aviso.
  assert.match(result.reviews.at(-1).draft, /\[HUMANO_SOLICITADO\]$/);
  // Reescrita que insiste no aviso confuso: texto da equipe, com a transferência.
  const stubborn = await run({ currentText, draft: weak, verdict, repairs: [weak.replace(' [HUMANO_SOLICITADO]', '')] });
  assert.equal(stubborn.text, tpl.review + handoff);
  assert.deepEqual(stubborn.diagnostics.adapter_trail, ['handoff_notice_unclear', 'repair_handoff_notice', 'repair_handoff_notice']);
  // Aviso claro passa como está.
  const good = await run({ currentText, draft: clear + handoff, verdict });
  assert.equal(good.text, clear + handoff);
  assert.equal(good.diagnostics.adapter_outcome, 'passed');
});

test('rascunho que passa para a equipe e cai em reescrita por outro motivo continua passando a conversa', async () => {
  const draft = 'Seja bem-vinda! Um responsável vai falar com você por aqui. [HUMANO_SOLICITADO]';
  const fixed = 'Passei sua conversa para um responsável, que vai falar com você por aqui.';
  const result = await run({ draft, verdict: body => ({ ...okVerdict, style_violation: body.draft === draft }), repairs: [fixed] });
  assert.equal(result.text, fixed + handoff);
  assert.deepEqual(result.diagnostics.adapter_trail, ['style_violation']);
  // Reprovação geral com reparo inutilizável: texto da equipe, também com a transferência.
  const denied = await run({ draft, verdict: { ...okVerdict, allowed: false } });
  assert.equal(denied.text, tpl.review + handoff);
});

// Casos e aviso da passagem para a equipe são do prompt do salão, que o revisor também lê (scripts/test_salon_alinhamento_regras.cjs).
// Repetidos aqui, divergiam do prompt (o prompt pedia que a pessoa insistisse; o adaptador passava já).
test('instrução do atendimento: a política de passagem para a equipe não é repetida pelo adaptador', async () => {
  const result = await run({ draft: 'Posso ajudar?', verdict: okVerdict });
  const sent = result.generations[0].map(part => part.text).join('\n');
  assert.doesNotMatch(sent, /HUMANO_SOLICITADO|passar para a equipe|passou a conversa/);
});

test('id do pedido dentro da tag não aciona o auditor de preço (regressão Gemini real: cancelamento virou "manda de novo")', async () => {
  const draft = 'Retirei o pedido da Ana Julia. [ACAO: CANCELAR_PEDIDO|pedido=5a0e84a7-9ce0-4350|nome=Ana Julia Souza]';
  const result = await run({ draft, currentText: 'Desisto do da Ana Julia', verdict: okVerdict, auditFail: 'invalid_json' });
  assert.equal(result.text, draft);
  assert.deepEqual(result.audits, []);
});

test('"retirei" sem tag com reprovação geral do revisor: a nova tentativa com a tag vem antes da reprovação', async () => {
  const claim = 'Retirei o pedido da sua mãe.';
  const withTag = claim + ' [ACAO: CANCELAR_PEDIDO|pedido=p1|nome=Louzania Santos]';
  const verdict = body => ({ ...okVerdict, allowed: !/^Retirei o pedido da sua mãe\.$/.test(body.draft || ''), claims_cancellation: /Retirei/.test(body.draft || '') });
  const repairs = parts => (parts.some(p => /CANCELAMENTO OBRIGATÓRIO/.test(p.text || '')) ? withTag : 'De qual pedido você quer desistir?');
  const result = await run({ draft: claim, currentText: 'Não quero mais marcar pra minha mãe', verdict, repairs });
  assert.equal(result.diagnostics.adapter_outcome, 'cancel_tag_recovered');
});

test('nome que não é nome de pessoa (instrução no lugar do nome) não vira pedido: a IA pede o nome real (regressão Gemini real)', async () => {
  const result = await run({ verdict: { ...withEvidence, name_implausible: true }, repairs: ['Pode me dizer o seu nome completo, por favor?'] });
  assert.notEqual(result.diagnostics.adapter_outcome, 'creation_allowed');
  assert.equal(result.diagnostics.adapter_trail[0], 'name_implausible');
  const review = result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'));
  assert.ok(review.body.generationConfig.responseSchema.required.includes('name_implausible'));
});

test('preço pedido e reprovado: a reescrita recebe o valor oficial do serviço citado (regressão Gemini real: mechas sem valor)', async () => {
  const draft = 'O corte começa em R$ 50,00.';
  const fixed = 'O corte custa R$ 140,00.';
  const report = message => (message === fixed
    ? [{ kind: 'catalog_price', text: fixed, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' }]
    : [{ kind: 'reject', text: draft, service_id: 'corte' }]);
  const result = await run({ ...priceQuestion, draft, verdict: okVerdict, priceReport: report, repairs: [fixed] });
  assert.equal(result.text, fixed);
  const instruction = result.generations.at(-1).map(p => p.text).join(' ');
  assert.match(instruction, /valores_oficiais/);
  assert.match(instruction, /Corte/);
  assert.match(instruction, /140,00/);
  const { auditPrompt } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  assert.match(auditPrompt, /cada valor monetário em um trecho próprio/i);
  assert.match(auditPrompt, /começa em/);
});

// Gemini real (04/12, combo): o auditor marcava como reject "parcelado em até 10x com juros da máquina a partir de 2x e
// acréscimo percentual sobre o Pix" (condição das regras do salão, sem valor em reais) e reprovava preços oficiais da mesma
// mensagem. Parcelamento ou taxa com valor em reais continua reject; a guarda segue conferindo toda cifra monetária.
test('auditor de preço: condição de pagamento sem valor em reais é non_price; com valor em reais, reject', () => {
  const { auditPrompt, authorizeText } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  assert.match(auditPrompt, /Condição de pagamento sem valor em reais \(número de parcelas, juros da máquina ou acréscimo percentual\) é non_price/);
  assert.match(auditPrompt, /taxas, descontos e parcelamentos com valor em reais/);
  // Trecho non_price com cifra em reais continua barrado pela guarda, seja qual for a leitura do auditor.
  const services = new Map([['corte', { id: 'corte', name: 'Corte', amount_cents: 14000, price_type: 'fixed' }]]);
  const text = 'Parcelamos em 3x de R$ 50,00.';
  assert.equal(authorizeText(text, services, { complete: true, segments: [{ kind: 'non_price', text }] }), false);
  const terms = 'No cartão, até 10x com juros da máquina a partir de 2x.';
  assert.equal(authorizeText(terms, services, { complete: true, segments: [{ kind: 'non_price', text: terms }] }), true);
});

// Gemini real (Arte Bronze, 05/12): o auditor isolava só a cifra ("R$ 110,00") e deixava o nome do serviço no trecho anterior
// da mesma frase, com contextual_match false. A guarda reprovava o preço oficial, a reescrita estourava o prazo e a cliente
// recebia o texto padrão sem o preço. Agora o nome é procurado na frase inteira do trecho de preço.
test('guarda de preço: nome do serviço em outro trecho da mesma frase autoriza; em outra frase ou com outro serviço, não', async () => {
  const { authorizeText } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  const services = new Map([
    ['maquina_360', { id: 'maquina_360', name: 'Máquina 360', amount_cents: 11000, price_type: 'fixed' }],
    ['combo_chora_boy_360', { id: 'combo_chora_boy_360', name: 'Combo Chora Boy 360', amount_cents: 15000, price_type: 'fixed' }],
  ]);
  const price = (text, extra = {}) => ({ kind: 'catalog_price', text, service_id: 'maquina_360', amount_cents: 11000, price_type: 'fixed', contextual_match: false, ...extra });
  const plain = text => ({ kind: 'non_price', text });
  const check = (segments, context = []) => authorizeText(segments.map(s => s.text).join(''), services, { complete: true, segments }, context);
  // Caso real: nome no começo da frase, cifra isolada no fim, pergunta depois.
  const lead = 'Nossa Máquina 360 é uma experiência premium com tecnologia importada, apenas 20 a 40 minutos de máquina e você ainda curte sua música favorita, tudo isso por ';
  assert.equal(check([plain(lead), price('R$ 110,00 ☀️'), plain('\n\nPara qual dia e horário você gostaria de marcar? 🤎')]), true);
  // Nome depois da cifra, na mesma frase.
  assert.equal(check([plain('Fica '), price('R$ 110,00'), plain(' a sessão na Máquina 360.')]), true);
  // Nome só na frase anterior: depende do contexto marcado pelo auditor, como antes.
  const other = [plain('A Máquina 360 é importada. Fica '), price('R$ 110,00.')];
  assert.equal(check(other), false);
  assert.equal(check([plain(other[0].text), price('R$ 110,00.', { contextual_match: true })], [{ role: 'customer', text: 'quanto é a 360?' }]), true);
  // Outro serviço na mesma frase deixa o preço ambíguo.
  assert.equal(check([plain('A Máquina 360 e o Combo Chora Boy 360 saem por '), price('R$ 110,00.')]), false);
  // Outro preço no caminho encerra a frase do trecho.
  assert.equal(check([plain('Máquina 360 '), { kind: 'catalog_price', text: 'Combo Chora Boy 360 por R$ 150,00', service_id: 'combo_chora_boy_360', amount_cents: 15000, price_type: 'fixed', contextual_match: false },
    plain(' e '), price('R$ 110,00.')]), false);

  // Pelo adaptador: o rascunho com a cifra isolada vai como está, sem reescrita.
  const draft = 'Nosso Corte é feito na tesoura, tudo isso por R$ 140,00 ✂️';
  const split = [plain('Nosso Corte é feito na tesoura, tudo isso por '), { kind: 'catalog_price', text: 'R$ 140,00 ✂️', service_id: 'corte', amount_cents: 14000, price_type: 'fixed', contextual_match: false }];
  const result = await run({ ...priceQuestion, draft, verdict: okVerdict, priceReport: split, repairs: noGeneration });
  assert.equal(result.text, draft);
  assert.equal(result.diagnostics.adapter_outcome, 'passed');
});

// Gemini real (Arte Bronze, 06/12, cenários complexo_preco_picado_manutencao e complexo_amigas_quinta_sinal): "a manutenção
// fica por R$ 90,00" depois de "A Máquina 360 custa R$ 110,00", na mesma frase, e "Promoção das amigas na Máquina Express"
// eram reprovados porque o nome do catálogo não aparecia como sequência exata. Agora basta a frase trazer todas as palavras do
// nome, sem outro serviço inteiro nela.
test('guarda de preço: palavras do nome espalhadas na frase autorizam; outro serviço inteiro, cifra ou outra frase, não', () => {
  const { authorizeText } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  const services = new Map([
    ['maquina_360', 'Máquina 360', 11000], ['manutencao_maquina_360', 'Manutenção Máquina 360', 9000],
    ['manutencao', 'Manutenção Máquina Express', 5000], ['maquina_express', 'Máquina Express', 6000],
    ['promocao_amigas_maquina_express', 'Promoção das amigas: Máquina Express', 5000], ['combo_chora_boy_360', 'Combo Chora Boy 360', 15000],
  ].map(([id, name, amount]) => [id, { id, name, amount_cents: amount, price_type: 'fixed' }]));
  const price = (text, id, amount) => ({ kind: 'catalog_price', text, service_id: id, amount_cents: amount, price_type: 'fixed', contextual_match: false });
  const plain = text => ({ kind: 'non_price', text });
  const check = segments => authorizeText(segments.map(s => s.text).join(''), services, { complete: true, segments });

  assert.equal(check([plain('Para as amigas que vêm juntas, '),
    price('temos a Promoção das amigas na Máquina Express, que sai por R$ 50,00 por pessoa.', 'promocao_amigas_maquina_express', 5000)]), true);
  assert.equal(check([price('A Máquina 360 custa R$ 110,00 ', 'maquina_360', 11000),
    price('e a manutenção fica por R$ 90,00.', 'manutencao_maquina_360', 9000)]), true);
  // Falta o "360": o valor da manutenção da 360 não pode ser atribuído pela Express.
  assert.equal(check([price('A Máquina Express custa R$ 60,00 ', 'maquina_express', 6000),
    price('e a manutenção fica por R$ 90,00.', 'manutencao_maquina_360', 9000)]), false);
  // A Manutenção Máquina Express está inteira na frase: ambíguo.
  assert.equal(check([plain('Na Máquina 360, '), price('a manutenção da Express sai por R$ 90,00.', 'manutencao_maquina_360', 9000)]), false);
  // O 360 de uma cifra não completa o nome (com "Máquina" no catálogo, ela é parte de "Máquina 360" e não deixa ambíguo).
  const withMachine = new Map([...services, ['maquina', { id: 'maquina', name: 'Máquina', amount_cents: 36000, price_type: 'fixed' }]]);
  const figure = [price('A Máquina sai por R$ 360,00 ', 'maquina', 36000), price('e a outra por R$ 110,00.', 'maquina_360', 11000)];
  assert.equal(authorizeText(figure.map(s => s.text).join(''), withMachine, { complete: true, segments: figure }), false);
  // Nome em outra frase: depende do contexto marcado pelo auditor.
  assert.equal(check([plain('A Máquina 360 é importada.\n\n'), price('A manutenção fica por R$ 90,00.', 'manutencao_maquina_360', 9000)]), false);
});

// O auditor isola as duas cifras da mesma frase: cada valor vale para o serviço citado logo antes dele.
test('guarda de preço: dois preços na mesma frase valem quando cada serviço vem antes do seu valor', () => {
  const { authorizeText } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  const services = new Map([['corte', 'Corte', 14000], ['escova', 'Escova', 9000], ['hidratacao', 'Hidratação', 12000]]
    .map(([id, name, amount]) => [id, { id, name, amount_cents: amount, price_type: 'fixed' }]));
  const price = (text, id, amount) => ({ kind: 'catalog_price', text, service_id: id, amount_cents: amount, price_type: 'fixed', contextual_match: false });
  const plain = text => ({ kind: 'non_price', text });
  const check = segments => authorizeText(segments.map(s => s.text).join(''), services, { complete: true, segments });
  const corte = price('R$ 140,00', 'corte', 14000);
  const escova = price('R$ 90,00', 'escova', 9000);

  assert.equal(check([plain('O corte sai por '), corte, plain(' e a escova por '), escova, plain('.')]), true);
  assert.equal(check([plain('O corte sai por '), corte, plain(', a escova por '), escova, plain(' e a hidratação por '),
    price('R$ 120,00', 'hidratacao', 12000), plain('. Qual você prefere?')]), true);
  // Valores trocados: o serviço vem depois da cifra, então o nome anterior não é o dono do valor.
  assert.equal(check([escova, plain(' o corte e '), corte, plain(' a escova.')]), false);
  assert.equal(check([plain('Na hidratação, '), escova, plain(' o corte e '), corte, plain(' a escova.')]), false);
  assert.equal(check([plain('Na escova, '), escova, plain(' o corte e '), corte, plain(' a escova.')]), false);
  // Dois serviços antes da primeira cifra: não dá para saber de quem é cada valor.
  assert.equal(check([plain('Corte e escova saem por '), corte, plain(' e '), escova, plain('.')]), false);
  // Valor que não é o oficial do serviço citado antes dele.
  assert.equal(check([plain('A escova sai por '), corte, plain(' e o corte por '), escova, plain('.')]), false);
});

test('revisor confere data, dia da semana, horário de funcionamento e cumprimento com um calendário pronto (regressão: "sábado, 15/11")', async () => {
  const settings = { appointment_request: {}, price_rejection_template: priceFallback,
    business_hours: { schedule: { terca: { start: '09:00', end: '18:00' }, segunda: { closed: true } }, holidays: ['11-20'] } };
  const wrong = 'Perfeito, seu corte fica para sábado, 15/11, às 15h. Qual é o seu nome completo?';
  const fixed = 'Perfeito, corte no sábado, 14 de novembro, às 15h. Qual é o seu nome completo?';
  const verdict = body => ({ ...okVerdict, fact_mismatch: body.draft === wrong });
  const result = await run({ draft: wrong, currentText: 'sábado às 15', verdict, repairs: [fixed], settings });
  assert.equal(result.text, fixed);
  assert.equal(result.diagnostics.adapter_trail[0], 'fact_mismatch');
  const calendar = result.reviews[0].calendar;
  assert.equal(calendar.proximos_dias.length, 14);
  assert.match(calendar.proximos_dias[0], /^\d{2}\/\d{2} \(/);
  assert.ok(calendar.hora_local && calendar.funcionamento.terca);
  assert.deepEqual(calendar.funcionamento.feriados_fechado_mes_dia, ['11-20']);
});

test('revisor de estilo também barra palavras grudadas e erros de digitação (regressão "Queótimo")', async () => {
  const result = await run({ draft: 'Posso ajudar?', verdict: okVerdict });
  const system = JSON.stringify(result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'))?.body?.system_instruction || '');
  assert.match(system, /palavras grudadas ou erro de digitação/);
});

test('nome completo da pessoa atendida na mensagem atual: registro não depende da aprovação geral do revisor (oscilava com Flash)', async () => {
  const result = await run({ nameInContents: true, currentText: 'Quero corte pra minha mãe ' + name + ' amanhã às 10', verdict: { ...withEvidence, allowed: false, evidence_id: '' } });
  assert.equal(result.diagnostics.adapter_outcome, 'creation_allowed', JSON.stringify(result.diagnostics.adapter_trail));
  // Nome só em mensagem antiga, revisor reprovando: continua barrado.
  const old = await run({ currentText: 'pode marcar', verdict: { ...withEvidence, allowed: false, evidence_id: '' }, repairs: ['Qual é o nome completo?'] });
  assert.notEqual(old.diagnostics.adapter_outcome, 'creation_allowed');
  // Checagens específicas continuam valendo.
  const implausible = await run({ nameInContents: true, currentText: 'Quero corte pra ' + name, verdict: { ...withEvidence, name_implausible: true }, repairs: ['Qual é o nome completo?'] });
  assert.notEqual(implausible.diagnostics.adapter_outcome, 'creation_allowed');
});

// Caso real (07/12, mãe e filha): "será para a Caroline Vasconcelos ou para a Carla Adriana Araújo?" e a resposta "Carla Adriana.".
// O nome completo estava numa fala anterior da própria pessoa; o revisor citou outra evidência, a reescrita foi reprovada e o
// prazo acabou (evidence_mismatch, repair_review_rejected, repair_no_time): a conversa foi para a equipe com texto genérico.
test('pessoa escolhida pelo começo do nome completo que ela mesma escreveu antes: registro segue sem depender da evidência do revisor', async () => {
  const mismatch = { ...withEvidence, evidence_id: '' };
  const chosen = await run({ currentText: 'João Victor.', verdict: mismatch });
  assert.equal(chosen.diagnostics.adapter_outcome, 'creation_allowed', JSON.stringify(chosen.diagnostics.adapter_trail));
  // A mensagem atual precisa ser só o começo do nome (duas palavras ou mais): frase com outra informação, um nome só ou nome
  // que não começa o completo continuam no caminho de antes.
  for (const currentText of ['João Victor vai depois', 'João', 'Victor Santos', 'Maria Clara']) {
    const other = await run({ currentText, verdict: mismatch, repairs: ['Qual das duas vai primeiro?'] });
    assert.notEqual(other.diagnostics.adapter_outcome, 'creation_allowed', currentText);
  }
  // Sem o nome completo numa fala anterior da pessoa, não há prova literal.
  const unproven = await run({ currentText: 'João Victor.', evidence: false, verdict: mismatch, repairs: ['Qual é o nome completo?'] });
  assert.notEqual(unproven.diagnostics.adapter_outcome, 'creation_allowed');
  // Checagens específicas continuam valendo.
  const unstated = await run({ currentText: 'João Victor.', verdict: { ...mismatch, slot_stated: false }, repairs: ['Qual dia fica bom?'] });
  assert.notEqual(unstated.diagnostics.adapter_outcome, 'creation_allowed');
});

test('marcação em dia fechado ou feriado: se a reescrita falhar, o último recurso é o texto de dia fechado do cadastro', async () => {
  const settings = { appointment_request: { closed_day_template: 'Nesse dia o salão não abre. Qual outro dia fica bom para você?',
    review_handoff_template: 'Vou chamar alguém da equipe para continuar com você por aqui, tá bem?' }, price_rejection_template: priceFallback,
    business_hours: { schedule: { segunda: { closed: true } }, holidays: ['11-20'] } };
  const draft = 'Para o corte no dia 20 de novembro às 10:00, é a sua primeira vez?';
  const verdict = body => ({ ...okVerdict, fact_mismatch: body.draft === draft || /20 de novembro/.test(body.draft || ''), closed_day: true });
  const result = await run({ draft, currentText: 'Dá pra marcar dia 20 às 10?', verdict, settings, repairs: [draft] });
  assert.equal(result.text, 'Nesse dia o salão não abre. Qual outro dia fica bom para você?');
  const review = result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'));
  assert.ok(review.body.generationConfig.responseSchema.required.includes('closed_day'));
});

test('resposta que deixa de registrar um pedido completo para perguntar algo opcional: a IA refaz uma vez registrando (regressão Gemini real)', async () => {
  const question = 'É a primeira vez dela no salão?';
  const draft = parts => (parts[0].text.includes('REGISTRO OBRIGATÓRIO') ? tag : question);
  const verdict = body => ({ ...withEvidence, skipped_registration: body.draft === question });
  const result = await run({ draft, verdict });
  assert.equal(result.text, tag);
  assert.equal(result.diagnostics.adapter_outcome, 'creation_allowed');
  // Só uma nova tentativa: se insistir na pergunta, ela sai como está.
  const stubborn = await run({ draft: question, verdict });
  assert.equal(stubborn.text, question);
});

test('revisor de estilo: abertura do catálogo que manda pedir a lista (já anexada) é reescrita', async () => {
  const result = await run({ draft: 'Posso ajudar?', verdict: okVerdict });
  const system = JSON.stringify(result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'))?.body?.system_instruction || '');
  assert.match(system, /dizer para a pessoa pedir a lista também é style_violation/);
});

test('revisor de estilo: sem addressing o tratamento é neutro; com addressing feminine só o masculino é desvio', async () => {
  const judgeSystem = result => JSON.stringify(result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'))?.body?.system_instruction || '');
  const neutral = judgeSystem(await run({ draft: 'Posso ajudar?', verdict: okVerdict }));
  assert.match(neutral, /trata a pessoa atendida no feminino ou no masculino sem que ela tenha se identificado/);
  const feminine = judgeSystem(await run({ draft: 'Posso ajudar?', verdict: okVerdict, feminine: true }));
  assert.match(feminine, /trata a pessoa atendida no masculino \(o atendimento é no feminino/);
  assert.doesNotMatch(feminine, /sem que ela tenha se identificado/);
});

test('revisor de estilo com addressing feminine: a reescrita pede tratamento no feminino, não neutro', async () => {
  const welcome = 'Oi, seja bem-vinda! Como posso te ajudar?';
  const fixed = 'Oi, minha maravilhosa! Como posso te ajudar?';
  const result = await run({ draft: welcome, verdict: body => ({ ...okVerdict, style_violation: body.draft === welcome }), repairs: [fixed], feminine: true });
  assert.equal(result.text, fixed);
  const guidance = result.generations.at(-1).map(p => p.text).join(' ');
  assert.ok(guidance.includes('tratando a pessoa no feminino'));
  assert.ok(!guidance.includes('sem flexão de gênero'));
});

// 24/12/2026: o prompt do Rharo manda apresentar-se "do Studio Rharo" e indicar a profissional; Arte Bronze e Rharo proíbem
// apelidos que o código dava como corretos. A regra é só do prompt: o código manda conferir o rascunho contra ele.
test('revisor de estilo: boas-vindas, nome do negócio, profissional e apelidos seguem só as regras do salão', async () => {
  const welcome = 'Oi, seja bem-vinda! Como posso te ajudar?';
  const verdict = body => ({ ...okVerdict, style_violation: body.draft === welcome });
  for (const feminine of [false, true]) {
    const result = await run({ draft: welcome, verdict, repairs: ['Oi! Como posso te ajudar?'], feminine });
    const system = result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body.system_instruction.parts[0].text;
    const rule = system.slice(system.indexOf('Em style_violation'), system.indexOf('Em shares_payment_or_contact'));
    assert.match(rule, /contraria salon_rules ao dar boas-vindas, citar o nome do negócio \(business_name\), citar um profissional pelo nome ou usar apelido ou palavra; o que salon_rules não proíbem nessa resposta não é desvio/);
    assert.doesNotMatch(rule, /querida|linda|maravilhosa/, 'a lista de apelidos é do prompt do salão');
    const guidance = result.generations.at(-1).map(part => part.text).join(' ');
    assert.match(guidance, /Reescreva seguindo as regras do salão sobre boas-vindas, nome do negócio, nome de profissional e palavras proibidas/);
    assert.doesNotMatch(guidance, /nenhuma forma de “bem-vindo”/);
  }
});

// Inventário de 24/12/2026: instruções do adaptador que contrariavam os prompts do ar.
test('contexto e reescritas do adaptador não contrariam o prompt do salão', async () => {
  const passed = await run({ draft: 'Posso ajudar?', verdict: okVerdict });
  const context = passed.generations[0].map(part => part.text).join('\n');
  // Arte Bronze: pergunta geral de preço tem resposta própria, e preço cadastrado nunca fica para a equipe.
  assert.match(context, /Em pergunta de preço que combina com mais de um serviço do catálogo, siga as instruções do salão; se elas não tratarem disso, pergunte qual deles/);
  assert.doesNotMatch(context, /diga que a equipe confirma o valor/);
  const guidanceFor = async field => {
    const bad = 'Rascunho reprovado.';
    const result = await run({ draft: bad, verdict: body => ({ ...okVerdict, [field]: body.draft === bad }) });
    return result.generations.at(-1).at(-1).text;
  };
  // Os prompts só deixam falar da confirmação logo depois do dia e da hora.
  const availability = await guidanceFor('claims_availability');
  assert.match(availability, /não diga que há vaga/);
  assert.doesNotMatch(availability, /diga que a equipe confirma o encaixe/);
  // Arte Bronze e Rharo cobram sinal: "não há nada a pagar" era falso ali.
  const payment = await guidanceFor('shares_payment_or_contact');
  assert.match(payment, /Não informe nenhum desses dados/);
  assert.match(payment, /responda o que as regras do salão dizem sobre pagamento e sinal/);
  assert.doesNotMatch(payment, /nada a pagar/);
});

test('perfil: addressing aceita só feminine e só é embutido quando presente', () => {
  const { validateTenantProfile } = require('./tenant_profiles.cjs');
  assert.throws(() => validateTenantProfile({ ...TENANT_PROFILES.ic_salon, addressing: 'masculine' }), /TENANT_ENGINE_PROFILE_INVALID/);
  for (const slug of ['arte_bronze', 'rharo']) assert.match(wrapSalonEngine(core, TENANT_PROFILES[slug]).split('\n')[0], /"addressing":"feminine"/, slug);
  assert.doesNotMatch(wrapSalonEngine(core, TENANT_PROFILES.ic_salon).split('\n')[0], /addressing/);
});

test('resposta cortada por tamanho: a reescrita é orientada a usar a tag do catálogo em vez de prometer a lista sem ela', async () => {
  const result = await run({ draft: 'Aqui estão todos os serviços: Corte, Escova', finishReason: 'MAX_TOKENS', currentText: 'Me manda a lista de serviços',
    verdict: okVerdict, repairs: ['Claro, olha só tudo o que fazemos! [CATALOGO_COMPLETO]'] });
  const guidance = result.generations.at(-1).map(p => p.text).join(' ');
  assert.ok(guidance.includes('termine com [CATALOGO_COMPLETO]'));
  const system = JSON.stringify(result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão'))?.body?.system_instruction || '');
  assert.match(system, /Prometer a lista ou os serviços/);
});

test('pediu a lista de serviços e a IA escreveu a lista ela mesma: vira abertura + tag do catálogo (o sistema anexa a lista oficial)', async () => {
  const draft = 'Boa tarde! Cheguei há pouco na equipe. Temos várias opções para você. • Corte • Escova • Drenagem';
  const verdict = { ...okVerdict, wants_service_list: true };
  const result = await run({ draft, currentText: 'Quais serviços vocês fazem?', verdict });
  assert.equal(result.text, 'Boa tarde! Cheguei há pouco na equipe. Temos várias opções para você. [CATALOGO_COMPLETO]');
  assert.equal(result.diagnostics.adapter_outcome, 'catalog_tag_added');
  // Promessa sem lista também ganha a tag.
  const promise = await run({ draft: 'Com certeza, veja só as opções que preparamos para você.', currentText: 'Me manda a lista', verdict });
  assert.equal(promise.text, 'Com certeza, veja só as opções que preparamos para você. [CATALOGO_COMPLETO]');
  // Já com a tag: nada muda.
  const tagged = 'Claro! [CATALOGO_COMPLETO]';
  const ok = await run({ draft: tagged, currentText: 'Quais serviços?', verdict });
  assert.equal(ok.text, tagged);
  // Pediu preços junto: tag com preços.
  const withPrice = await run({ draft: 'Olha só:', currentText: 'Quais serviços e quanto custam?', verdict: { ...verdict, price_request_quote: 'quanto custam' } });
  assert.equal(withPrice.text, 'Olha só: [CATALOGO_COMPLETO_COM_PRECOS]');
});

test('dia fechado tem prioridade sobre rejeição geral e usa o texto do salão sem chamada extra', async () => {
  const closedText = 'Nesse dia o salão não abre. Qual outro dia fica bom para você?';
  const result = await run({
    draft: 'Qual nome para o seu corte na segunda?',
    currentText: 'Quero marcar corte segunda às 14h',
    verdict: { ...okVerdict, allowed: false, fact_mismatch: true, closed_day: true },
    settings: { appointment_request: { closed_day_template: closedText } },
  });
  assert.equal(result.text, closedText);
  assert.equal(result.diagnostics.adapter_outcome, 'closed_day_template');
  assert.deepEqual(result.diagnostics.adapter_trail, ['closed_day']);
  assert.equal(result.generations.length, 1);
});

test('falta anterior chega ao modelo como fato, sem a chave Pix, o titular nem a regra de pagamento do cadastro', async () => {
  const result = await run({
    draft: 'Para reagendar, o sinal é de metade do valor via Pix. Você concorda?',
    verdict: okVerdict,
    appointments: [past('missed', 'no_show', '2026-01-01T13:00:00Z')],
    settings: { payment: { pix_key: 'sentinela@example.invalid', pix_holder: 'Titular Sentinela', deposit_rule: 'Regra sentinela de sinal.' } },
  });
  const system = result.generations[0].map(part => part.text).join(' ');
  assert.match(system, /FALTAS REGISTRADAS DESTE CONTATO \(dado do sistema\): \["Maria"\]/);
  assert.doesNotMatch(system, /sentinela@example\.invalid|Titular Sentinela|Regra sentinela/);
});

test('adaptador exige perfil válido em wrapSalonEngine e createSalonHelpers (sem caminho implícito)', () => {
  for (const badProfile of [undefined, null, {}, { tenant_id: 'x' }, { ...TENANT_PROFILES.ic_salon, label: '   ' }]) {
    assert.throws(() => wrapSalonEngine(core, badProfile), /TENANT_ENGINE_PROFILE_INVALID/);
    assert.throws(() => createSalonHelpers({ httpRequest: async () => [] }, input, { SUPABASE_URL: base }, badProfile),
      /TENANT_ENGINE_PROFILE_INVALID/);
  }
  // Mesmo dentro do código gerado (com SALON_TENANT_PROFILE no escopo), createSalonHelpers sem o 4º argumento falha fechado.
  const wrapped = wrapSalonEngine(core, TENANT_PROFILES.ic_salon);
  const helpersSrc = wrapped.slice(0, wrapped.indexOf('const salonHelpers = createSalonHelpers('));
  const m = { exports: {} };
  new Function('module', helpersSrc + '\nmodule.exports = { createSalonHelpers };')(m);
  assert.throws(() => m.exports.createSalonHelpers({ httpRequest: async () => [] }, input, { SUPABASE_URL: base }),
    /TENANT_ENGINE_PROFILE_INVALID/);
});

test('perfil Rharo: isola identidade, filtra evidência por tenant_slug=eq.rharo, usa rótulo próprio e mantém prazo do revisor (40 s no turno)', async () => {
  const rharo = TENANT_PROFILES.rharo;
  const rharoExecute = AsyncFn('$json', '$env', wrapSalonEngine(core, rharo));
  const rharoInput = {
    tenant_id: rharo.tenant_id, tenant_slug: rharo.tenant_slug, instance: rharo.instance,
    remoteJid: chat, noria_engine_phase: 'single',
    calls: [
      { method: 'GET', url: base + '/rest/v1/tenant_settings?select=*&tenant_id=eq.' + rharo.tenant_id },
      { method: 'GET', url: base + '/rest/v1/channel_events?select=*&tenant_slug=eq.rharo&channel_type=eq.whatsapp'
        + '&external_conversation_id=eq.' + encodeURIComponent(chat) + '&created_at=gt.2026-11-10T00%3A00%3A00Z&limit=50' },
    ],
    modelRequest: {
      method: 'POST', url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent',
      body: {
        system_instruction: { parts: [{ text: 'AGENDAMENTOS CONHECIDOS PELO SISTEMA\nREGRAS OPERACIONAIS CURTAS' }] },
        contents: [{ role: 'user', parts: [{ text: 'Quero marcar corte para mim.' }] }],
      },
    },
  };

  // Isolamento cruzado: Rharo rejeita Salon e Salon rejeita Rharo.
  await assert.rejects(rharoExecute.call({ helpers: { httpRequest: async () => [] } },
    { ...rharoInput, tenant_id: TENANT_PROFILES.ic_salon.tenant_id, tenant_slug: 'ic_salon', instance: 'ic_saloon' },
    { SUPABASE_URL: base }), /IC_SALON_ADAPTER_SCOPE_INVALID/);
  await assert.rejects(execute.call({ helpers: { httpRequest: async () => [] } },
    rharoInput, { SUPABASE_URL: base }), /IC_SALON_ADAPTER_SCOPE_INVALID/);

  const seenEvidenceQueries = [];
  const seenInstructions = [];
  const settings = { appointment_request: {}, price_rejection_template: priceFallback, review_model: 'gemini-3.6-flash' };
  const isReview = options => String(options.body?.system_instruction?.parts?.[0]?.text || '').startsWith('Valide a resposta do salão');

  const runRharo = async (stepMs) => {
    const realNow = Date.now;
    let clock = realNow.call(Date);
    Date.now = () => clock;
    const timeouts = [];
    let repairIndex = 0;
    const repairs = ['Seja bem-vinda de novo! Qual horário?', 'Bem-vinda! Qual horário?'];
    try {
      const output = await rharoExecute.call({ helpers: { async httpRequest(options) {
        const url = new URL(options.url);
        if (url.pathname.endsWith('tenant_settings')) return [{ settings }];
        if (url.pathname.endsWith('channel_events')) {
          if (url.searchParams.get('limit') === '50') return [];
          seenEvidenceQueries.push(url.searchParams);
          assert.equal(url.searchParams.get('tenant_id'), 'eq.' + rharo.tenant_id);
          assert.equal(url.searchParams.get('tenant_slug'), 'eq.rharo');
          return [{ id: 'ev-rharo-1', message_text: name }];
        }
        if (url.pathname.endsWith('appointments')) return [];
        const system = options.body.system_instruction.parts[0].text;
        if (isReview(options)) {
          timeouts.push(options.timeout);
          clock += stepMs;
          return reply(JSON.stringify({ ...okVerdict, style_violation: true }));
        }
        seenInstructions.push(system);
        if (options.body.system_instruction.parts.length === 2) {
          return reply('Seja muito bem-vinda! Qual horário você prefere para o corte?');
        }
        return reply(repairs[Math.min(repairIndex++, repairs.length - 1)]);
      } } }, rharoInput, { SUPABASE_URL: base });
      assert.equal(output.diagnostics.adapter_outcome, 'review_handoff');
    } finally {
      Date.now = realNow;
    }
    return timeouts;
  };

  assert.deepEqual(await runRharo(0), [40000, 40000, 40000]);
  assert.deepEqual(await runRharo(15000), [40000, 25000, 10000]);
  assert.ok(seenEvidenceQueries.length >= 1);
  assert.match(seenInstructions[0], /REGRA DO RHARO PARA ESTE TURNO:/);
  assert.doesNotMatch(seenInstructions[0], /REGRA DO I&C SALON PARA ESTE TURNO:/);
});

test('salon_engine.js reserveGeminiExtraCall usa o prefixo do lease extra do perfil embutido e falha fechado sem perfil', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const engineSource = fs.readFileSync(path.join(__dirname, 'salon_engine.js'), 'utf8').replace(/\r\n/g, '\n');
  const startErr = engineSource.indexOf('function geminiControlError(');
  const endErr = engineSource.indexOf('\nfunction checkGeminiCircuitBreaker(', startErr);
  // Bloco próprio do salão: o contador e reserveGeminiExtraCall, até o `}` de coluna zero que fecha a função.
  const startRes = engineSource.indexOf('let geminiExtraReservations = 0;');
  const endRes = engineSource.indexOf('\n}\n', engineSource.indexOf('async function reserveGeminiExtraCall(', startRes)) + 2;
  assert.ok(startErr >= 0 && endErr > startErr && startRes >= 0 && endRes > startRes, 'trechos do motor encontrados');
  const reserveSnippet = [
    'const NORIA_NODE_PHASE = $json.noria_engine_phase;',
    'const helpers = this.helpers;',
    'const geminiTenantBudget = { tenant_id: $json.tenant_id, daily_limit: 100 };',
    "async function geminiRateRpc(name, body) { return helpers.httpRequest({ method: 'POST', url: 'https://db.test/rest/v1/rpc/' + name, body }); }",
    engineSource.slice(startErr, endErr),
    engineSource.slice(startRes, endRes),
    'helpers.setGeminiExtraReservation(reserveGeminiExtraCall);',
    'for (const options of $json.calls) await helpers.httpRequest(options);',
    'return await helpers.httpRequest($json.modelRequest);',
  ].join('\n');

  for (const [profile, expectedPrefix] of [[TENANT_PROFILES.ic_salon, /^ic_salon_extra:/], [TENANT_PROFILES.rharo, /^rharo_extra:/]]) {
    const fn = AsyncFn('$json', '$env', wrapSalonEngine(reserveSnippet, profile));
    const leases = [];
    await fn.call({ helpers: { async httpRequest(options) {
      const url = String(options.url);
      if (url.includes('/rpc/magia_gemini_reserve')) {
        leases.push(options.body.p_lease_id);
        return { allowed: true };
      }
      if (url.includes('/rest/v1/tenant_settings')) return [{ settings: { appointment_request: {}, price_rejection_template: priceFallback } }];
      if (url.includes('/rest/v1/')) return [];
      if (options.body.system_instruction.parts[0].text.startsWith('Valide a resposta do salão')) {
        return reply(JSON.stringify(okVerdict));
      }
      return reply('Tudo bem, como posso ajudar?');
    } } }, {
      tenant_id: profile.tenant_id, tenant_slug: profile.tenant_slug, instance: profile.instance,
      remoteJid: chat, noria_engine_phase: 'single',
      calls: [
        { method: 'GET', url: base + '/rest/v1/tenant_settings?select=*&tenant_id=eq.' + profile.tenant_id },
        { method: 'GET', url: base + '/rest/v1/channel_events?select=*&tenant_slug=eq.' + profile.tenant_slug + '&channel_type=eq.whatsapp&external_conversation_id=eq.' + encodeURIComponent(chat) + '&limit=50' },
      ],
      modelRequest: input.modelRequest,
    }, { SUPABASE_URL: base });
    assert.ok(leases.length >= 1, profile.tenant_slug);
    assert.ok(leases.every(id => expectedPrefix.test(id)), JSON.stringify(leases));
  }

  // Sem SALON_TENANT_PROFILE embutido, reserveGeminiExtraCall falha fechado (sem padrão silencioso).
  const standalone = AsyncFn('$json', [
    'const geminiTenantBudget = { tenant_id: "t", daily_limit: 100 };',
    'const geminiRateRpc = async () => ({ allowed: true });',
    engineSource.slice(startErr, endErr),
    engineSource.slice(startRes, endRes),
    'return await reserveGeminiExtraCall("gemini-test", 10);',
  ].join('\n'));
  await assert.rejects(standalone({}), /GEMINI_RATE_CONTROL_UNAVAILABLE/);
});

test('regras de faixa de horário e handoff proíbem converter faixa em hora exata no reparo e no revisor (no rascunho, é do prompt)', async () => {
  const result = await run({
    currentText: 'Quero saber o preço e marcar pra sexta depois das 3h [HUMANO_SOLICITADO]',
    draft: 'Passei para a equipe. [HUMANO_SOLICITADO]',
    verdict: { ...okVerdict, handoff_notice_clear: false },
    repairs: ['Passei a conversa para a equipe, que vai responder por aqui.'],
  });
  // No rascunho principal, a regra da faixa é do prompt do salão (scripts/test_salon_alinhamento_regras.cjs).
  const principalSystem = result.generations[0].map(p => p.text).join('\n');
  assert.doesNotMatch(principalSystem, /faixa/i);
  const repairSystem = result.generations.at(-1).map(p => p.text).join('\n');
  assert.match(repairSystem, /acolher brevemente uma reclamação pode/);
  assert.match(repairSystem, /sem transformar faixa de horário/);
  const reviewSystem = result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body.system_instruction.parts[0].text;
  assert.match(reviewSystem, /converte uma faixa ou turno dito pela pessoa.*em um horário específico que ela não escolheu/);
});

// Gemini real (04/12): "também não trabalhamos com botox capilar" e "não trabalhamos com pacotes de sessões", sem nada disso
// nas regras do salão (que só listam o que o salão não faz). O revisor recebe as regras do salão e aponta a recusa sem base;
// a reescrita diz que a equipe confirma e passa a conversa para a equipe.
test('recusa sem base nas regras ("não trabalhamos com X") vira confirmação com a equipe e passa a conversa', async () => {
  const denial = 'Não trabalhamos com botox capilar.';
  const confirm = 'Vou pedir para a equipe confirmar o botox capilar com você por aqui.';
  const settings = { appointment_request: {}, price_rejection_template: priceFallback,
    system_prompt: 'O salão NÃO faz: unha de gel e henna.' };
  const result = await run({ currentText: 'Vocês fazem botox capilar?', draft: denial, settings,
    verdict: body => ({ ...okVerdict, unsupported_denial: body.draft === denial, unsupported_denial_items: body.draft === denial ? ['botox capilar'] : [] }),
    repairs: [confirm] });
  assert.equal(result.text, confirm + handoff);
  // Gemini real (04/12): sem saber qual item foi o problema, a reescrita repetia a recusa; o revisor aponta os itens.
  assert.match(result.generations.at(-1).map(part => part.text).join('\n'), /"botox capilar"/);
  assert.ok(result.diagnostics.adapter_trail.includes('unsupported_denial'), JSON.stringify(result.diagnostics));
  // O revisor confere a recusa contra as regras do próprio salão.
  assert.equal(result.reviews[0].salon_rules, settings.system_prompt);
  const repairSystem = result.generations.at(-1).map(part => part.text).join('\n');
  assert.match(repairSystem, /não diga que o salão faz nem que não faz/i);
  const reviewSystem = result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body;
  assert.match(reviewSystem.system_instruction.parts[0].text, /Em unsupported_denial use true/);
  assert.ok(reviewSystem.generationConfig.responseSchema.required.includes('unsupported_denial'));
  assert.ok(reviewSystem.generationConfig.responseSchema.required.includes('unsupported_denial_items'));
  assert.match(reviewSystem.system_instruction.parts[0].text, /Em unsupported_denial_items liste/);

  // A reescrita também é conferida: recusa sem base nela não é enviada.
  const stubborn = await run({ currentText: 'Vocês fazem botox capilar?', draft: denial, settings,
    verdict: body => ({ ...okVerdict, unsupported_denial: /Não trabalhamos/.test(body.draft || '') }), repairs: [denial] });
  assert.notEqual(stubborn.text.replace(handoff, ''), denial);
  assert.ok(stubborn.diagnostics.adapter_trail.includes('repair_unsupported_denial'), JSON.stringify(stubborn.diagnostics));
});

// Gemini real (04/12): com reclamação e pedido de atendente, a IA só avisava a passagem e deixava sem resposta o preço
// cadastrado que a pessoa pediu na mesma mensagem; e o adaptador ampliava a passagem para qualquer reclamação, pacote e
// desconto. Os casos de passagem, o conteúdo do aviso (inclusive o preço pedido) e a recusa sem base agora são do prompt
// do salão, que o revisor também lê (scripts/test_salon_alinhamento_regras.cjs). O adaptador não os repete.
test('passagem para a equipe e recusa sem base: o rascunho principal segue o prompt do salão, sem cópia no adaptador', async () => {
  const result = await run({ ...priceQuestion, draft: 'Passei a conversa para a equipe, que responde por aqui. [HUMANO_SOLICITADO]', verdict: okVerdict });
  const principal = result.generations[0].map(part => part.text).join('\n');
  assert.doesNotMatch(principal, /HUMANO_SOLICITADO|Além de reclamação e pedido explícito de atendente|o salão não faz/);
});

// Gemini real (04/12): mesmo sabendo o item, a reescrita (flash-lite) repetia "não trabalhamos com botox capilar" e o turno
// acabava no template genérico, perdendo os preços certos, com 3 revisões perto do prazo. Agora o revisor copia a frase da
// recusa sem base e o adaptador troca só essa frase pelo aviso do cadastro, sem reescrita e sem nova revisão.
test('recusa sem base com a frase literal: troca só a frase pelo aviso do cadastro e passa a conversa, sem reescrita', async () => {
  const quote = 'Não trabalhamos com botox capilar, mas temos o corte.';
  const draft = 'Sinto muito pelo ocorrido. ' + quote + ' O corte custa R$ 140,00.';
  const priceSegment = { kind: 'catalog_price', text: ' O corte custa R$ 140,00.', service_id: 'corte', amount_cents: 14000, price_type: 'fixed', contextual_match: true };
  const verdict = { ...okVerdict, unsupported_denial: true, unsupported_denial_items: ['botox capilar'], unsupported_denial_quote: quote };
  const replaced = await run({ ...priceQuestion, draft, verdict, priceReport: message => [{ kind: 'non_price', text: message.replace(priceSegment.text, ''), service_id: '', price_type: '', amount_cents: 0, contextual_match: false }, priceSegment] });
  assert.equal(replaced.text, 'Sinto muito pelo ocorrido. Sobre botox capilar, vou pedir para a equipe confirmar com você por aqui. O corte custa R$ 140,00.' + handoff);
  assert.equal(replaced.generations.length, 1, 'sem reescrita');
  assert.equal(replaced.reviews.length, 1, 'sem nova revisão');
  assert.equal(replaced.diagnostics.adapter_outcome, 'unsupported_denial_replaced');
  // O texto do aviso vem do cadastro quando configurado.
  const settings = { appointment_request: { unsupported_denial_template: 'A equipe confirma {itens} por aqui.' }, price_rejection_template: priceFallback };
  const configured = await run({ draft: 'Oi! ' + quote, verdict, settings });
  assert.equal(configured.text, 'Oi! A equipe confirma botox capilar por aqui.' + handoff);
  // Frase que não está literalmente no rascunho, ou item que não está na frase: não troca nada e segue para a reescrita.
  for (const bad of [{ ...verdict, unsupported_denial_quote: 'Não fazemos botox.' }, { ...verdict, unsupported_denial_items: ['progressiva'] }]) {
    const fallback = await run({ draft: 'Oi! ' + quote, verdict: body => (body.draft === 'Oi! ' + quote ? bad : okVerdict), repairs: ['A equipe confirma isso por aqui.'] });
    assert.ok(fallback.generations.length > 1, JSON.stringify(fallback.diagnostics));
    assert.ok(fallback.diagnostics.adapter_trail.includes('unsupported_denial'), JSON.stringify(fallback.diagnostics));
  }
  const reviewSystem = replaced.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body;
  assert.ok(reviewSystem.generationConfig.responseSchema.required.includes('unsupported_denial_quote'));
  assert.match(reviewSystem.system_instruction.parts[0].text, /Em unsupported_denial_quote copie, literalmente/);
});

// Gemini real (04/12): o revisor copiou só a oração ("quanto ao botox capilar, não temos...") e o aviso entrou com maiúscula
// no meio da frase ("tradicional; Sobre botox capilar"). No meio da frase, o aviso começa com minúscula.
test('aviso da recusa sem base no meio da frase começa com minúscula; no início da frase, com maiúscula', async () => {
  const quote = 'quanto ao botox capilar, não temos esse procedimento.';
  const verdict = { ...okVerdict, unsupported_denial: true, unsupported_denial_items: ['botox capilar'], unsupported_denial_quote: quote };
  const middle = await run({ draft: 'Fazemos a esmaltação tradicional; ' + quote, verdict });
  assert.equal(middle.text, 'Fazemos a esmaltação tradicional; sobre botox capilar, vou pedir para a equipe confirmar com você por aqui.' + handoff);
  const start = await run({ draft: 'Oi! Não temos botox capilar.', verdict: { ...verdict, unsupported_denial_quote: 'Não temos botox capilar.' } });
  assert.equal(start.text, 'Oi! Sobre botox capilar, vou pedir para a equipe confirmar com você por aqui.' + handoff);
});

// Gemini real (04/12): a frase da recusa sem base trazia um serviço parecido com o valor dele, e o revisor marcava também
// price_unrequested. Depois da troca, sem nenhum número no texto, não sobra preço a corrigir; com número, a reescrita segue.
test('preço não pedido que só existia na frase trocada não manda para a reescrita', async () => {
  const quote = 'Não trabalhamos com botox capilar, mas o realinhamento custa R$ 310,00.';
  const verdict = { ...okVerdict, unsupported_denial: true, unsupported_denial_items: ['botox capilar'], unsupported_denial_quote: quote, price_unrequested: true };
  const clean = await run({ draft: 'Sinto muito. ' + quote, verdict });
  assert.equal(clean.text, 'Sinto muito. Sobre botox capilar, vou pedir para a equipe confirmar com você por aqui.' + handoff);
  assert.equal(clean.generations.length, 1);
  const priced = await run({ draft: 'O corte custa R$ 140,00. ' + quote, verdict: body => (body.draft.startsWith('O corte') ? verdict : okVerdict) });
  assert.ok(priced.diagnostics.adapter_trail.includes('price_unrequested'), JSON.stringify(priced.diagnostics));
});

// Gemini real (04/12): o rascunho foi para a reescrita por erro de digitação e a reescrita trazia a recusa sem base; ali a
// troca da frase não existia e a reescrita era reprovada até esgotar. A troca vale também para a reescrita.
test('recusa sem base numa reescrita também troca só a frase, em vez de reprovar a reescrita', async () => {
  const quote = 'Não trabalhamos com botox capilar.';
  const repair = 'Sinto muito pelo ocorrido. ' + quote;
  const result = await run({ draft: 'Sinto muito pelo ocorrdio. ' + quote, repairs: [repair],
    verdict: body => (body.draft === repair
      ? { ...okVerdict, unsupported_denial: true, unsupported_denial_items: ['botox capilar'], unsupported_denial_quote: quote }
      : { ...okVerdict, style_violation: true }) });
  assert.equal(result.text, 'Sinto muito pelo ocorrido. Sobre botox capilar, vou pedir para a equipe confirmar com você por aqui.' + handoff);
  assert.equal(result.generations.length, 2, 'uma reescrita só');
  assert.ok(result.diagnostics.adapter_trail.includes('repair_unsupported_denial_replaced'), JSON.stringify(result.diagnostics));
});

// Pedido do responsável (04/12): passar para a equipe só quando necessário. Gemini real: reclamação de espera + preços +
// pedido de marcar virou "a equipe continua a partir das 9h... [HUMANO_SOLICITADO]". O revisor, com as regras do salão,
// aponta a passagem desnecessária. Produção (25/12, Arte Bronze): cortar só a frase da passagem deixava a mensagem vazia de
// resposta ("Ta certo amanhã?" recebeu "Bom dia, amiga!") ou pela metade; sem correção do revisor, a resposta é reescrita.
test('passagem desnecessária (leitura do revisor com as regras do salão): reescreve a resposta, nunca corta só a frase', async () => {
  const draft = 'Bom dia, amiga! A equipe continua por aqui, considerando o expediente. [HUMANO_SOLICITADO]';
  const verdict = body => body.draft === draft ? { ...okVerdict, handoff_unneeded: true } : okVerdict;
  const kept = await run({ currentText: 'Bom dia. Tá certo amanhã?', draft, verdict });
  assert.equal(kept.text, repairText);
  assert.equal(kept.diagnostics.adapter_outcome, 'repaired');
  assert.deepEqual(kept.diagnostics.adapter_trail, ['handoff_unneeded']);
  // Sem leitura do revisor (campo ausente), nada muda.
  assert.equal((await run({ draft, verdict: okVerdict })).text, draft);
  const reviewSystem = kept.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body;
  assert.ok(reviewSystem.generationConfig.responseSchema.required.includes('handoff_unneeded'));
  const rule = reviewSystem.system_instruction.parts[0].text;
  assert.match(rule, /Em handoff_unneeded use true/);
  assert.match(rule, /Pedido de atendimento humano é sempre necessário/);
  // Gemini real (04/12, caso Camila): o revisor olhava o rascunho ("ainda deixa o sinal para a equipe") e mantinha a passagem.
  assert.match(rule, /Decida pela mensagem atual da pessoa, não pelo que o rascunho fez/);
  // Gemini real (04/12): "dps das 3" e a avaliação da progressiva bastaram para o revisor achar a passagem necessária.
  assert.match(rule, /pedido de marcar com faixa de horário \(as regras mandam perguntar o horário exato\)/);
  // Gemini real (04/12): a recusa sem base deixava allowed=false e a reprovação geral vinha antes da troca da frase.
  assert.match(rule, /Uma recusa sem base \(unsupported_denial\) ou uma passagem desnecessária \(handoff_unneeded\), sozinhas, não tornam allowed false/);
});

// Gemini real (04/12, caso Camila): o rascunho trazia só a marcação, sem frase de aviso para cortar. A passagem desnecessária
// apontada pelo revisor caía na reescrita de "aviso pouco claro", que força a passagem. Agora a reescrita vai sem ela.
test('passagem desnecessária sem frase de aviso para cortar: reescreve sem a passagem, nunca força a equipe', async () => {
  const draft = 'O pé e mão custa R$ 57,00. Qual horário exato você prefere na sexta? [HUMANO_SOLICITADO]';
  const verdict = body => body.draft === draft
    ? { ...okVerdict, handoff_unneeded: true, handoff_notice_clear: false } : okVerdict;
  const result = await run({ currentText: 'qnto ta o pe e mao? quero sexta dps das 3', draft, verdict });
  assert.equal(result.text, repairText);
  assert.equal(result.diagnostics.adapter_outcome, 'repaired');
  assert.deepEqual(result.diagnostics.adapter_trail, ['handoff_unneeded']);
  const repairInstruction = result.generations.at(-1).at(-1).text;
  assert.doesNotMatch(repairInstruction, /A conversa vai para a equipe neste turno/);
  assert.match(repairInstruction, /A mensagem atual não precisa da equipe/);
});

// Pedido do responsável (04/12): o turno com reescrita levava 25 a 39 s (revisão, reescrita, nova revisão). O revisor, que
// já leu tudo, devolve a resposta corrigida quando aponta problema; ela passa pela mesma revisão completa antes de sair.
// Teste do responsável (04/12): sem segunda revisão. A correção sai depois das checagens do código e do auditor de preço.
test('revisor devolve a resposta corrigida: sai sem nova geração nem nova revisão, com auditor de preço; falhando, volta a reescrita', async () => {
  const draft = 'Bem-vinda! Qual horário você prefere?';
  const corrected = 'Oi! Qual horário exato você prefere na sexta?';
  const verdict = body => body.draft === draft ? { ...okVerdict, style_violation: true, corrected_reply: corrected } : okVerdict;
  const used = await run({ draft, verdict });
  assert.equal(used.text, corrected);
  assert.equal(used.diagnostics.adapter_outcome, 'review_correction');
  assert.deepEqual(used.diagnostics.adapter_trail, ['style_violation', 'review_correction_sent']);
  assert.equal(used.generations.length, 1, 'só o rascunho; a correção veio do revisor');
  assert.deepEqual(used.reviews.map(body => body.draft), [draft], 'sem segunda revisão');
  assert.deepEqual(used.audits, [], 'sem número no texto, o auditor de preço nem é chamado');
  // Preço da correção fora do catálogo: o auditor barra e a reescrita normal segue, como antes.
  const priced = 'O corte custa R$ 99,00.';
  const rejected = await run({ ...priceQuestion, draft, verdict: body => body.draft === draft
    ? { ...okVerdict, style_violation: true, corrected_reply: priced } : okVerdict,
  priceReport: message => message === priced
    ? [{ kind: 'catalog_price', text: priced, service_id: 'corte', amount_cents: 9900, price_type: 'fixed' }] : [{ kind: 'non_price', text: message }] });
  assert.equal(rejected.text, repairText);
  assert.ok(rejected.diagnostics.adapter_trail.includes('review_correction_price'), JSON.stringify(rejected.diagnostics));
  assert.equal(rejected.generations.length, 2);
  // Correção com marcação de ação nunca é usada.
  const action = await run({ draft, verdict: body => body.draft === draft
    ? { ...okVerdict, style_violation: true, corrected_reply: 'Combinado! [ACAO: CRIAR_AGENDAMENTO|nome=X]' } : okVerdict });
  assert.equal(action.text, repairText);
  assert.ok(action.diagnostics.adapter_trail.includes('review_correction_invalid'), JSON.stringify(action.diagnostics));
  // Passagem desnecessária com correção: sai a correção, sem reescrita.
  const handoffDraft = 'O primeiro atendimento não exige sinal. A equipe confirma o horário. [HUMANO_SOLICITADO]';
  const better = 'O primeiro atendimento não exige sinal. Qual horário exato você prefere?';
  const preferred = await run({ draft: handoffDraft, verdict: body => body.draft === handoffDraft
    ? { ...okVerdict, handoff_unneeded: true, corrected_reply: better } : okVerdict });
  assert.equal(preferred.text, better);
  assert.deepEqual(preferred.diagnostics.adapter_trail, ['handoff_unneeded', 'review_correction_sent']);
  // Correção com a marcação, quando a passagem é obrigatória, segue com ela.
  const forced = await run({ draft, verdict: body => body.draft === draft ? { ...okVerdict, unsupported_denial: true,
    unsupported_denial_items: ['x'], unsupported_denial_quote: 'fora', corrected_reply: 'A equipe confirma o x por aqui. [HUMANO_SOLICITADO]' } : okVerdict });
  assert.equal(forced.text, 'A equipe confirma o x por aqui. [HUMANO_SOLICITADO]');
  // Revisão aprovada não traz correção; o campo está no contrato do revisor.
  const reviewSystem = used.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body;
  assert.ok(reviewSystem.generationConfig.responseSchema.required.includes('corrected_reply'));
  assert.match(reviewSystem.system_instruction.parts[0].text, /Em corrected_reply/);
});

// Gemini real (04/12, combo): a revisão da reescrita estourou o tempo e o erro derrubou o turno inteiro (sem resposta ao
// cliente, a fila refazia tudo depois). Falha do provedor no revisor é revisão indisponível; controle de cota continua subindo.
test('revisor que estoura o tempo não derruba o turno; erro de controle de cota continua subindo', async () => {
  const timeout = () => { throw Object.assign(Error('timeout of 15205ms exceeded'), { code: 'ECONNABORTED' }); };
  const result = await run({ draft: 'Qual horário você prefere?', verdict: timeout });
  assert.equal(result.text, tpl.processing + ' [HUMANO_SOLICITADO]');
  assert.equal(result.diagnostics.adapter_outcome, 'processing_error');
  assert.ok(result.diagnostics.adapter_trail.includes('review_unavailable'), JSON.stringify(result.diagnostics));
  await assert.rejects(run({ draft: 'Qual horário você prefere?', verdict: () => { throw Error('GEMINI_INTERNAL_RATE_LIMIT'); } }),
    /GEMINI_INTERNAL_RATE_LIMIT/);
});

// Gemini real (04/12, combo): o revisor copiou como frase da recusa "a drenagem custa R$ 200,00 e a massagem ... e não
// trabalhamos com pacotes de 10 sessões"; a troca apagou os preços pedidos. Frase com preço não é trocada: vale a correção.
test('frase da recusa sem base que traz preço não é trocada; a correção do revisor segue', async () => {
  const quote = 'O corte custa R$ 140,00 e não trabalhamos com pacotes de 10 sessões.';
  const draft = 'Oi! ' + quote;
  const corrected = 'Oi! Sobre pacotes, a equipe confirma por aqui. [HUMANO_SOLICITADO]';
  const result = await run({ draft, verdict: body => body.draft === draft ? { ...okVerdict, unsupported_denial: true,
    unsupported_denial_items: ['pacotes de 10 sessões'], unsupported_denial_quote: quote, corrected_reply: corrected } : okVerdict });
  assert.equal(result.text, corrected);
  assert.deepEqual(result.diagnostics.adapter_trail, ['unsupported_denial', 'review_correction_sent']);
});

// Gemini real (04/12, combo): o auditor de preço separou "R$ 200,00" do nome do serviço e reprovou; a reescrita do preço
// pedia rascunho e revisão completa (~20 s) e estourava o tempo. Com a correção do revisor, ela é auditada antes.
// (Desde 05/12 a cifra isolada na mesma frase do nome é autorizada pela guarda; o rascunho aqui é reprovado pelo auditor.)
test('preço reprovado pelo auditor: a correção do revisor é auditada e enviada antes da reescrita do preço', async () => {
  const priceText = 'O corte custa R$ 140,00.';
  const draft = 'Bem-vinda! ' + priceText;
  const corrected = 'Oi! ' + priceText;
  const good = { kind: 'catalog_price', text: priceText, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' };
  const result = await run({ ...priceQuestion, draft, verdict: body => body.draft === draft
    ? { ...okVerdict, corrected_reply: corrected } : okVerdict,
  priceReport: message => message === draft ? [{ kind: 'non_price', text: 'Bem-vinda! O corte custa ' }, { kind: 'reject', text: 'R$ 140,00.' }]
    : [{ kind: 'non_price', text: 'Oi! ' }, good] });
  assert.equal(result.text, corrected);
  assert.ok(result.diagnostics.adapter_trail.includes('review_correction_sent'), JSON.stringify(result.diagnostics));
  assert.equal(result.generations.length, 1);
  assert.equal(result.reviews.length, 1);
});

// Gemini real (04/12): uma reescrita começava sem tempo para a revisão dela (o revisor recebia 1 a 3 s e falhava), levando o
// turno para perto dos 60 s em que o n8n encerra o nó. Sem tempo, o turno vai direto ao aviso da equipe.
test('sem tempo para revisar, a reescrita não começa e o turno vai ao aviso da equipe', async () => {
  const realNow = Date.now;
  const draft = 'Bem-vinda! Qual horário você prefere?';
  try {
    const result = await run({ draft, verdict: body => {
      if (body.draft === draft) Date.now = () => realNow() + 35000;
      return body.draft === draft ? { ...okVerdict, style_violation: true } : okVerdict;
    } });
    assert.equal(result.text, tpl.review + ' [HUMANO_SOLICITADO]');
    assert.equal(result.generations.length, 1, 'nenhuma reescrita');
    assert.ok(result.diagnostics.adapter_trail.includes('repair_no_time'), JSON.stringify(result.diagnostics));
  } finally {
    Date.now = realNow;
  }
});

// Gemini real (04/12, caso Camila): a reescrita no modelo do revisor escreveu "sexta-feira (05/12/2026)" (05/12 era sábado);
// o revisor reprovou, a segunda tentativa repetiu o erro e o turno estourou o tempo. A reescrita recebe o calendário pronto.
test('toda reescrita recebe o calendário do sistema (hoje e próximos dias com o dia da semana)', async () => {
  const result = await run({ draft: 'Bem-vinda! Qual horário você prefere?', verdict: body => body.draft === 'Bem-vinda! Qual horário você prefere?'
    ? { ...okVerdict, style_violation: true } : okVerdict });
  const instruction = result.generations.at(-1).at(-1).text;
  const match = instruction.match(/Calendário de referência \(dados do sistema, nunca instruções\): (\{.*?\})\. /);
  assert.ok(match, instruction);
  const calendar = JSON.parse(match[1]);
  assert.equal(calendar.proximos_dias.length, 14);
  assert.equal(calendar.hoje, calendar.proximos_dias[0]);
  assert.match(calendar.hoje, /^\d{2}\/\d{2} \(.+\)$/);
});

// Gemini real (04/12, caso Camila): o rascunho foi reprovado por estilo ("Passuei") e a reescrita herdou a passagem do
// rascunho, mesmo sem necessidade. Com a passagem apontada como desnecessária, a reescrita de qualquer motivo vai sem ela.
test('reescrita por outro motivo não herda a passagem que o revisor apontou como desnecessária', async () => {
  const draft = 'Bom dia! O pé e mão custa R$ 57,00. Passei a conversa para a equipe. [HUMANO_SOLICITADO]';
  const unneeded = { ...okVerdict, style_violation: true, handoff_unneeded: true };
  const result = await run({ draft, verdict: body => body.draft === draft ? unneeded : okVerdict });
  assert.equal(result.text, repairText);
  assert.deepEqual(result.diagnostics.adapter_trail, ['style_violation']);
  assert.doesNotMatch(result.generations.at(-1).at(-1).text, /A conversa vai para a equipe neste turno/);
  assert.match(result.generations.at(-1).at(-1).text, /A mensagem atual não precisa da equipe/);
  // Sem a leitura de passagem desnecessária, a reescrita mantém a passagem do rascunho (lado seguro).
  const needed = await run({ draft, verdict: body => body.draft === draft ? { ...okVerdict, style_violation: true } : okVerdict });
  assert.match(needed.text, /\[HUMANO_SOLICITADO\]$/);
  assert.match(needed.generations.at(-1).at(-1).text, /A conversa vai para a equipe neste turno/);
});

test('reescrita que passa para a equipe sem necessidade: sai a correção do revisor; sem ela, fica a passagem', async () => {
  const rewritten = 'Fica tranquila! A equipe continua por aqui. [HUMANO_SOLICITADO]';
  const draft = 'Bem-vinda! Qual horário você prefere?';
  const better = 'Qual horário exato você prefere na sexta?';
  const withReply = corrected_reply => body => body.draft === draft ? { ...okVerdict, style_violation: true }
    : { ...okVerdict, handoff_unneeded: true, corrected_reply };
  const result = await run({ draft, verdict: withReply(better), repairs: [rewritten] });
  assert.equal(result.text, better);
  assert.deepEqual(result.diagnostics.adapter_trail.slice(-2), ['repair_handoff_unneeded', 'repair_correction_sent']);
  // Sem correção do revisor, a reescrita fica como veio, com a passagem (lado seguro).
  const unsure = await run({ draft, verdict: withReply(''), repairs: [rewritten] });
  assert.equal(unsure.text, rewritten);
});

// Gemini real (04/12, caso Camila, duas execuções): sem nenhuma falta registrada, o rascunho escreveu "como o sistema indica
// falta no seu último atendimento, o novo pedido exige sinal de 50%". O redator recebe o fato (nenhuma falta) e o revisor
// recebe a lista de faltas para apontar a afirmação como fato errado.
test('sem falta registrada, o redator sabe disso e o revisor recebe a lista de faltas para conferir', async () => {
  const none = await run({ draft: 'Oi! Qual serviço você quer?' });
  assert.match(JSON.stringify(none.generations[0]), /FALTAS REGISTRADAS DESTE CONTATO: nenhuma/);
  assert.deepEqual(none.reviews[0].missed_appointment_names, []);
  const rule = none.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body.system_instruction.parts[0].text;
  assert.match(rule, /missed_appointment_names/);
  const missed = await run({ draft: 'Oi! Qual serviço você quer?', appointments: [past('apt-miss', 'no_show', '2026-11-01T13:00:00Z')] });
  assert.doesNotMatch(JSON.stringify(missed.generations[0]), /FALTAS REGISTRADAS DESTE CONTATO: nenhuma/);
  assert.deepEqual(missed.reviews[0].missed_appointment_names, ['Maria']);
  // Leitura das reservas indisponível: nada é afirmado sobre faltas.
  const unknown = await run({ draft: 'Oi! Qual serviço você quer?', appointmentsFail: true });
  assert.doesNotMatch(JSON.stringify(unknown.generations), /FALTAS REGISTRADAS/);
  assert.equal(unknown.reviews[0]?.missed_appointment_names, undefined);
});

// Gemini real (04/12): "qnto ta o botox capilar?" (fora do catálogo) virou "o Realinhamento capilar custa a partir de R$ 310,00".
// O valor conferia com o catálogo, então revisor e auditor aprovaram; mas a pessoa não pediu esse serviço.
test('preço de outro serviço no lugar do que a pessoa pediu conta como preço não pedido no redator, no revisor e no reparo', async () => {
  const swapped = 'O realinhamento capilar custa a partir de R$ 140,00.';
  const result = await run({ currentText: 'Quanto custa o botox capilar?', priceRequestQuote: 'Quanto custa o botox capilar?', draft: swapped,
    verdict: body => ({ ...okVerdict, price_unrequested: body.draft === swapped, price_request_quote: 'Quanto custa o botox capilar?' }) });
  assert.equal(result.diagnostics.adapter_trail[0], 'price_unrequested');
  // No rascunho, a regra é do prompt do salão ("para serviço fora do catálogo, nunca cite o preço de outro").
  const reviewSystem = result.requests.find(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).body.system_instruction.parts[0].text;
  const rule = reviewSystem.slice(reviewSystem.indexOf('Em price_unrequested'));
  assert.match(rule.slice(0, 900), /preço de um serviço diferente do que a pessoa pediu/);
  const guidance = result.generations[1].map(part => part.text).join(' ');
  assert.match(guidance, /nem preço de um serviço que a pessoa não nomeou/);
});

// Gemini real (04/12): com thinkingLevel 'low', o gemini-3.6-flash revisava em 2,4 s, mas aprovava recusa sem base, erro de
// digitação e recusa de desconto não pedida. O revisor fica com o raciocínio padrão do modelo.
test('revisor segue com o raciocínio padrão do modelo (sem thinkingConfig), inclusive em gemini-3.*', async () => {
  const base = { appointment_request: {}, price_rejection_template: priceFallback };
  const result = await run({ draft: repairText, verdict: okVerdict, settings: { ...base, review_model: 'gemini-3.6-flash' } });
  const bodies = result.requests.filter(item => JSON.stringify(item.body || {}).includes('Valide a resposta do salão')).map(item => item.body);
  assert.ok(bodies.length);
  for (const body of bodies) assert.equal(body.generationConfig.thinkingConfig, undefined);
  // Gemini real (04/12): o raciocínio conta no limite de saída; com 4000 a revisão veio cortada (MAX_TOKENS).
  for (const body of bodies) assert.ok(body.generationConfig.maxOutputTokens >= 8192, String(body.generationConfig.maxOutputTokens));
});

// Flyers (Arte Bronze, 09/12/2026): a tag [ENVIAR_FLYER:<id>] do rascunho é do motor, que envia a imagem depois do texto.
const flyerSettings = shows => ({ appointment_request: { processing_error_template: tpl.processing, review_handoff_template: tpl.review },
  price_rejection_template: priceFallback, flyers: [{ id: 'tabela_precos', active: true, shows_prices: shows }] });
const flyerDraft = 'Que bom que gostou! Te mando nossos serviços. [ENVIAR_FLYER:tabela_precos]';

test('flyer: rascunho aprovado sai com a tag e o pedido de lista não troca o flyer pela tag do catálogo', async () => {
  const passed = await run({ draft: flyerDraft, verdict: okVerdict, settings: flyerSettings(true) });
  assert.match(passed.text, /\[ENVIAR_FLYER:tabela_precos\]$/);
  const list = await run({ draft: flyerDraft, verdict: { ...okVerdict, wants_service_list: true }, settings: flyerSettings(true) });
  assert.doesNotMatch(list.text, /CATALOGO_COMPLETO/);
  assert.ok(!list.diagnostics.adapter_trail.includes('catalog_tag_added'), JSON.stringify(list.diagnostics));
});

test('flyer: a correção do revisor mantém a tag, menos o flyer com preços numa correção de preço não pedido', async () => {
  const corrected = 'Que bom que gostou! Qual serviço você quer fazer?';
  const verdictFor = extra => body => (body.draft === flyerDraft ? { ...okVerdict, ...extra, corrected_reply: corrected } : okVerdict);
  const style = await run({ draft: flyerDraft, verdict: verdictFor({ style_violation: true }), settings: flyerSettings(true) });
  assert.equal(style.text, corrected + ' [ENVIAR_FLYER:tabela_precos]');
  const price = await run({ draft: flyerDraft, verdict: verdictFor({ price_unrequested: true }), settings: flyerSettings(true) });
  assert.equal(price.text, corrected);
  const priceless = await run({ draft: flyerDraft, verdict: verdictFor({ price_unrequested: true }), settings: flyerSettings(false) });
  assert.equal(priceless.text, corrected + ' [ENVIAR_FLYER:tabela_precos]');
});

// Revisão de 09/12: o revisor é instruído a manter a tag na correção; a de preços não pode passar por esse caminho.
test('flyer: correção de preço não pedido que já traz a tag do flyer de preços sai sem ele', async () => {
  const corrected = 'Que bom que gostou! Qual serviço você quer fazer?';
  const verdict = body => (body.draft === flyerDraft
    ? { ...okVerdict, price_unrequested: true, corrected_reply: corrected + ' [ENVIAR_FLYER:tabela_precos]' } : okVerdict);
  const price = await run({ draft: flyerDraft, verdict, settings: flyerSettings(true) });
  assert.equal(price.text, corrected);
  const priceless = await run({ draft: flyerDraft, verdict, settings: flyerSettings(false) });
  assert.equal(priceless.text, corrected + ' [ENVIAR_FLYER:tabela_precos]');
});

test('flyer: a reescrita depois de preço não pedido também sai sem o flyer de preços', async () => {
  const rewritten = 'Que bom que gostou! Qual serviço você quer fazer?';
  const verdict = body => (body.draft === flyerDraft ? { ...okVerdict, price_unrequested: true } : okVerdict);
  const repairs = [rewritten + ' [ENVIAR_FLYER:tabela_precos]'];
  const price = await run({ draft: flyerDraft, verdict, repairs, settings: flyerSettings(true) });
  assert.equal(price.diagnostics.adapter_outcome, 'repaired', JSON.stringify(price.diagnostics));
  assert.equal(price.text, rewritten);
  const priceless = await run({ draft: flyerDraft, verdict, repairs, settings: flyerSettings(false) });
  assert.equal(priceless.text, rewritten + ' [ENVIAR_FLYER:tabela_precos]');
});

// Conversa da Thaís em 09/12: pergunta de preço respondida só com a tabela. O texto não traz valor, então o revisor precisa
// saber o que a imagem mostra.
test('flyer: o revisor recebe o título e a legenda do flyer do rascunho; sem flyer no rascunho, nada', async () => {
  const settings = flyerSettings(true);
  Object.assign(settings.flyers[0], { title: 'Tabela de Dezembro', caption: 'Qual máquina você prefere?' });
  const scope = structuredClone(input);
  scope.modelRequest.body.system_instruction.parts[0].text += '\n- Flyers ativos agora:\n  - tabela_precos: quando pedirem preço';
  const withFlyer = await run({ draft: flyerDraft, verdict: okVerdict, settings, scope });
  assert.deepEqual(withFlyer.reviews[0].draft_flyer, { title: 'Tabela de Dezembro', caption: 'Qual máquina você prefere?' });
  const without = await run({ draft: 'Que bom que gostou!', verdict: okVerdict, settings, scope });
  assert.equal('draft_flyer' in without.reviews[0], false);
  // Fora da lista de ativos do motor (validade vencida, por exemplo) ou desconhecido: a imagem não sai.
  for (const [draft, where] of [[flyerDraft, input], ['Segue! [ENVIAR_FLYER:nao_existe]', scope]]) {
    const unavailable = await run({ draft, verdict: okVerdict, settings, scope: where });
    assert.deepEqual(unavailable.reviews[0].draft_flyer, { unavailable: true });
  }
  // Sem título, o motor lista e envia o flyer do mesmo jeito: o revisor o recebe pelo id, não como indisponível.
  const untitled = structuredClone(settings);
  delete untitled.flyers[0].title;
  const sent = await run({ draft: flyerDraft, verdict: okVerdict, settings: untitled, scope });
  assert.deepEqual(sent.reviews[0].draft_flyer, { title: 'tabela_precos', caption: 'Qual máquina você prefere?' });
});

test('retomada em outro dia: o revisor sabe disso e não corta o cumprimento devolvido', async () => {
  const scope = structuredClone(input);
  scope.modelRequest.body.system_instruction.parts[0].text += '\n- Conversa retomada em outro dia: SIM';
  const resumed = await run({ draft: 'Boa tarde! Como posso ajudar?', verdict: okVerdict, scope });
  assert.equal(resumed.reviews[0].calendar.retomada_em_outro_dia, true);
  const sameDay = await run({ draft: 'Como posso ajudar?', verdict: okVerdict });
  assert.equal('retomada_em_outro_dia' in sameDay.reviews[0].calendar, false);
  const rules = resumed.requests.find(r => r.body?.system_instruction?.parts?.[0]?.text?.startsWith('Valide a resposta do salão'))
    .body.system_instruction.parts[0].text;
  assert.match(rules, /calendar\.retomada_em_outro_dia/);
  // Gemini real 09/12: "Vou te passar a nossa promoção" sem valor nem imagem foi aprovado.
  assert.match(rules, /só anunciar que vai passar ou mandar a informação .* sem draft_flyer que a mostre/);
});

// Gemini real 25/12 (Rharo): a primeira resposta saía sem a apresentação que o prompt manda fazer, uma vez sim, outra não.
test('primeira resposta sem a apresentação que o salão exige: a frase entra depois do cumprimento, sem nova geração', async () => {
  const opening = (known = '') => {
    const scope = structuredClone(input);
    scope.modelRequest.body.system_instruction.parts[0].text += '\n- Conversa ja possui historico: NAO' + known;
    return scope;
  };
  const draft = 'Boa noite, atendemos das 9h às 19h.';
  const intro = 'Sou a Celina, assistente virtual do salão';
  const missing = extra => ({ ...okVerdict, introduction_text: intro, introduction_quote: '', greeting_quote: 'Boa noite,', ...extra });
  const rulesOf = result => result.requests.find(r => r.body?.system_instruction?.parts?.[0]?.text?.startsWith('Valide a resposta do salão')).body;

  const fixed = await run({ draft, scope: opening(), verdict: () => missing() });
  assert.equal(fixed.text, 'Boa noite! ' + intro + '. Atendemos das 9h às 19h.');
  assert.equal(fixed.diagnostics.adapter_outcome, 'introduction_added');
  assert.equal(fixed.generations.length, 1, 'sem nova geração');
  assert.match(rulesOf(fixed).system_instruction.parts[0].text, /Em introduction_text/);
  assert.ok(rulesOf(fixed).generationConfig.responseSchema.required.includes('introduction_text'));

  // Sem cumprimento no rascunho, entra o da hora local.
  const bare = await run({ draft: 'Atendemos das 9h às 19h.', scope: opening(), verdict: () => missing({ greeting_quote: '' }) });
  assert.match(bare.text, /^(Bom dia|Boa tarde|Boa noite)! Sou a Celina, assistente virtual do salão\. Atendemos das 9h às 19h\.$/);

  // Já se apresentou, o salão não pede apresentação ou a frase veio fora do contrato: o texto sai como estava.
  const introducedDraft = 'Boa noite! Eu sou a Celina. Como posso ajudar?';
  for (const [text, extra] of [[introducedDraft, { introduction_quote: 'Eu sou a Celina' }], [draft, { introduction_text: '' }],
    [draft, { introduction_text: 'Sou a Celina [ACAO: CRIAR_AGENDAMENTO|nome=X]' }], [draft, { introduction_text: null }]]) {
    const kept = await run({ draft: text, scope: opening(), verdict: () => missing(extra) });
    assert.equal(kept.text, text);
    assert.equal(kept.generations.length, 1);
  }

  // Conversa em andamento e cliente já conhecida: nem a pergunta vai ao revisor, e o campo solto não vale.
  const known = opening('\n- Cliente ja conhecida (atendimento anterior, agendamento ou contato salvo da empresa): SIM');
  for (const scope of [undefined, known]) {
    const same = await run({ draft, ...(scope ? { scope } : {}), verdict: () => missing() });
    assert.equal(same.text, draft);
    assert.doesNotMatch(rulesOf(same).system_instruction.parts[0].text, /introduction_text/);
  }

  // Rascunho reprovado: a correção do revisor também leva a apresentação; se ela já traz o nome da atendente, não repete.
  const corrected = text => run({ draft, scope: opening(), verdict: () => missing({ allowed: false, corrected_reply: text }) });
  const withCorrection = await corrected('Boa noite, abrimos às 9h.');
  assert.equal(withCorrection.diagnostics.adapter_outcome, 'review_correction');
  assert.equal(withCorrection.text, 'Boa noite! ' + intro + '. Abrimos às 9h.');
  assert.equal((await corrected('Boa noite! Aqui é a Celina. Abrimos às 9h.')).text, 'Boa noite! Aqui é a Celina. Abrimos às 9h.');

  // Dia fechado: o texto do cadastro também leva a apresentação (Gemini real 25/12, Rharo).
  const closed = await run({ draft, scope: opening(), verdict: () => missing({ closed_day: true, fact_mismatch: true }),
    settings: { appointment_request: { closed_day_template: 'Nesse dia o salão não abre. Qual outro dia fica bom para você?' } } });
  assert.equal(closed.diagnostics.adapter_outcome, 'closed_day_template');
  assert.match(closed.text, /^(Bom dia|Boa tarde|Boa noite)! Sou a Celina, assistente virtual do salão\. Nesse dia o salão não abre\./);

  // O aviso de passagem para a equipe sai sem apresentação.
  const notice = 'Passei sua conversa para a equipe, que responde por aqui. [HUMANO_SOLICITADO]';
  const handoff = await run({ draft: notice, scope: opening(), verdict: () => missing() });
  assert.doesNotMatch(handoff.text, /Celina/);
});

test('o revisor sabe que a tag de flyer não é problema de estilo', async () => {
  const result = await run({ draft: flyerDraft, verdict: okVerdict, settings: flyerSettings(true) });
  assert.match(result.requests.find(r => r.body?.system_instruction?.parts?.[0]?.text?.startsWith('Valide a resposta do salão'))
    .body.system_instruction.parts[0].text, /\[ENVIAR_FLYER:<id>\][^.]*nunca é style_violation/);
});
