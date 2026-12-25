const assert = require('node:assert/strict');
const { loadFunctions, readSource } = require('./lib/core_test_harness.cjs');
const productionLike = require('./lib/genesis_test_fixture.cjs').genesisSettings();

// Funções reais do motor, sem cópias simuladas.
const noria = loadFunctions(readSource(), null, {
  tenantSlug: 'wesley_automoveis', chatId: '5511999999999@s.whatsapp.net', inputJson: {}, console,
  tenantBusinessRules: { modules: {} },
}, ['salesDialogueTopics', 'salesNaturalDialogue', 'salesSemanticEvidenceProofs', 'salesPhotoActionProofs', 'salesMediaFactId', 'salesTextOnlyAuditIssue']);

// Load Kanban projection logic
const eventsToKanbanModule = require('../app/src/services/kanban/eventsToKanban.js');
const eventsToKanban = eventsToKanbanModule.eventsToKanban;

// Tenant settings fixtures
const genesisSettings = {
  business_facts: productionLike.business_facts,
  timezone: 'America/Sao_Paulo',
  business_hours: {
    schedule: {
      segunda: { start: '09:00', end: '18:00' },
      terca: { start: '09:00', end: '18:00' },
      quarta: { start: '09:00', end: '18:00' },
      quinta: { start: '09:00', end: '18:00' },
      sexta: { start: '09:00', end: '18:00' },
      sabado: { start: '09:00', end: '14:00' },
      domingo: { closed: true }
    }
  },
  sales: {
    hot_lead_rule: 'deposit_30_and_financing_documents_v1',
    collect_documents: true,
    required_financing_documents: productionLike.sales.required_financing_documents,
    stage_keys: {
      initial: 'sales_new',
      qualifying: 'sales_qualifying',
      financing: 'sales_financing',
      hot: 'sales_hot',
      human: 'sales_human',
      appraisal: 'sales_appraisal',
      closed: 'sales_closed',
      after_sales: 'sales_after_sales',
      warm: 'sales_warm',
      cold: 'sales_cold'
    }
  },
  sdr_rules: {
    hot_lead_percent: 30
  }
};

const nubiaSettings = {
  timezone: 'America/Sao_Paulo',
  business_hours: {
    schedule: {
      segunda: { start: '08:00', end: '18:00' },
      terca: { start: '08:00', end: '18:00' },
      quarta: { start: '08:00', end: '18:00' },
      quinta: { start: '08:00', end: '18:00' },
      sexta: { start: '08:00', end: '18:00' },
      sabado: { start: '08:00', end: '18:00' },
      domingo: { closed: true }
    }
  }
};

// ==========================================
// SCENARIO 1: Out of hours, simple inquiry
// ==========================================
console.log('--- SCENARIO 1: Out of hours, simple inquiry ("Boa noite, vocês têm motos?") ---');
{
  const refDate = new Date('2026-10-16T23:30:00-03:00'); // Friday 23:30 BRT (Closed)
  const context = { tenant: { id: 'genesis-1' }, settings: { settings: genesisSettings } };
  const bh = noria.tenantBusinessHoursStatus(context, refDate);
  assert.equal(bh.is_open, false, 'Genesis must be closed at 23:30');
  assert.equal(bh.next_opening.day_label, 'amanhã');
  assert.equal(bh.next_opening.time, '09:00');

  // Quem conversa é o Gemini: o motor não escreve texto comercial próprio, nem fora do horário.
  assert.equal(noria.salesRecoverSafeDialogue(), '', 'O motor não pode inventar fala; o turno fica para o operador');
  console.log('✓ Scenario 1 passed: horário calculado e nenhuma fala pronta do motor');
}

// ==========================================
// SCENARIO 2: Out of hours, financing collection & temperature
// ==========================================
console.log('\n--- SCENARIO 2: Out of hours, financing inquiry ("Quero financiar essa Crosser", "Dou 15 mil de entrada") ---');
{
  const context = { tenant: { id: 'genesis-1' }, settings: { settings: genesisSettings } };
  const product = { id: 'prod-crosser', model: 'Yamaha Crosser 150', price_cents: 2000000, status: 'announced', offerable: true };

  // Parse amount "Dou 15 mil de entrada"
  const amountParsed = noria.salesAmount('Dou 15 mil de entrada', { current_product: product });
  assert.equal(amountParsed, 1500000, 'Deposit must be parsed as 15.000,00 (1500000 cents)');

  // Collection step
  const collection = noria.salesFinancingCollection(
    context,
    { payment_mode: 'financing', intent: 'buy', deposit_cents: 1500000, customer_name: '' },
    {},
    product
  );
  assert.equal(collection.active, true, 'Financing collection must be active');
  assert.equal(collection.next_field, 'customer_name', 'Next field should be customer_name');

  // Temperature calculation: 15k on 20k is 75% (> 30%), but docs not yet complete -> warm
  const temp = noria.salesFinancingTemperature(
    { payment_mode: 'financing', deposit_cents: 1500000, customer_name: 'Carlos Silva' },
    product,
    {}, // no docs yet
    context
  );
  assert.equal(temp.temperature, 'warm', 'Temperature must be warm without docs');
  assert.ok(1500000 >= temp.threshold_cents, 'Deposit (15k) exceeds 30% threshold (6k)');

  console.log('✓ Scenario 2 passed: entrada de 15 mil lida, temperatura morna e próximo campo definido');
}

// ==========================================
// SCENARIO 3: Out of hours, human request
// ==========================================
console.log('\n--- SCENARIO 3: Out of hours, human request ("Quero falar com um vendedor") ---');
{
  const context = { tenant: { id: 'genesis-1' }, settings: { settings: genesisSettings } };

  // Case 3A: Friday night (23:30 BRT) -> opens Saturday at 09:00 ("amanhã às 09:00")
  const friNight = new Date('2026-10-16T23:30:00-03:00');
  const bhFri = noria.tenantBusinessHoursStatus(context, friNight);
  assert.equal(bhFri.is_open, false, 'Genesis must be closed on Friday at 23:30');
  assert.equal(bhFri.next_opening.day_label, 'amanhã');
  assert.equal(bhFri.next_opening.time, '09:00');
  assert.equal(bhFri.next_opening.formatted, 'amanhã às 09:00');
  const replyFri = noria.salesHandoffMessage(context, null, false, bhFri);
  assert.match(replyFri, /amanhã às 09:00/i);
  assert.match(replyFri, /fora do horário comercial/i);

  // Case 3B: Saturday afternoon after 14h (15:30 BRT) -> Sunday closed -> opens Monday at 09:00 ("segunda-feira às 09:00")
  const satAfternoon = new Date('2026-10-17T15:30:00-03:00');
  const bhSat = noria.tenantBusinessHoursStatus(context, satAfternoon);
  assert.equal(bhSat.is_open, false, 'Genesis must be closed on Saturday at 15:30 (closes at 14:00)');
  assert.equal(bhSat.next_opening.day_label, 'segunda-feira');
  assert.equal(bhSat.next_opening.time, '09:00');
  assert.equal(bhSat.next_opening.formatted, 'segunda-feira às 09:00');
  const replySat = noria.salesHandoffMessage(context, null, false, bhSat);
  assert.match(replySat, /segunda-feira às 09:00/i);
  assert.match(replySat, /fora do horário comercial/i);

  // Case 3C: Sunday (11:00 BRT) -> opens Monday at 09:00 ("amanhã às 09:00")
  const sunMorning = new Date('2026-10-18T11:00:00-03:00');
  const bhSun = noria.tenantBusinessHoursStatus(context, sunMorning);
  assert.equal(bhSun.is_open, false, 'Genesis must be closed on Sunday');
  assert.equal(bhSun.next_opening.day_label, 'amanhã');
  assert.equal(bhSun.next_opening.time, '09:00');
  assert.equal(bhSun.next_opening.formatted, 'amanhã às 09:00');
  const replySun = noria.salesHandoffMessage(context, null, false, bhSun);
  assert.match(replySun, /amanhã às 09:00/i);
  assert.match(replySun, /fora do horário comercial/i);

  console.log('✓ Scenario 3 passed: Friday 23h ("amanhã às 09:00"), Saturday 15h30 ("segunda-feira às 09:00"), and Sunday 11h ("amanhã às 09:00") all verified exact.');
}

// ==========================================
// SCENARIO 4: In-hours, human request
// ==========================================
console.log('\n--- SCENARIO 4: In-hours, human request ("Quero falar com um vendedor") ---');
{
  const refDate = new Date('2026-10-14T14:30:00-03:00'); // Wednesday 14:30 BRT (Open)
  const context = { tenant: { id: 'genesis-1' }, settings: { settings: genesisSettings } };
  const hoursStatus = noria.tenantBusinessHoursStatus(context, refDate);
  assert.equal(hoursStatus.is_open, true, 'Must be open on Wednesday afternoon');

  const reply = noria.salesHandoffMessage(context, { id: 'op-1', name: 'Wesley' }, false, hoursStatus);
  assert.doesNotMatch(reply, /fora do horário/i, 'Must not claim closed during business hours');
  assert.match(reply, /vou passar seu atendimento/i, 'Must state handoff in progress');
  console.log('✓ Scenario 4 passed: In-hours handoff message is prompt and natural:', reply);
}

// ==========================================
// SCENARIO 5: Handoff with unconfigured operator
// ==========================================
console.log('\n--- SCENARIO 5: Handoff with unconfigured operator (No fictitious operator) ---');
{
  const refDate = new Date('2026-10-14T14:30:00-03:00');
  const context = { tenant: { id: 'genesis-1' }, settings: { settings: genesisSettings } };
  const hoursStatus = noria.tenantBusinessHoursStatus(context, refDate);

  const reply = noria.salesHandoffMessage(context, null, false, hoursStatus);
  assert.doesNotMatch(reply, /o null|o undefined|vendedor falso/i, 'No fictitious operator name');
  assert.match(reply, /um atendente|a equipe/i, 'Must refer to unassigned team/attendant cleanly');
  console.log('✓ Scenario 5 passed: Unassigned handoff uses clean team language:', reply);
}

// ==========================================
// SCENARIO 6: Shift change & Ownership preservation
// ==========================================
console.log('\n--- SCENARIO 6: Shift change & Ownership preservation ---');
{
  // Night event: customer transferred at 23:00
  const nightEvent = {
    id: 'evt-night-1',
    channel_type: 'whatsapp',
    external_conversation_id: '5521988887777',
    created_at: '2026-10-16T23:00:00-03:00',
    direction: 'inbound',
    handoff: true,
    stage: 'Atendimento humano',
    raw_payload: {
      human_dispatch: {
        status: 'awaiting_business_hours',
        within_business_hours: false,
        next_opening: 'amanhã às 09:00'
      }
    }
  };

  const nightLead = {
    id: 'lead-1',
    channel_type: 'whatsapp',
    chat_id: '5521988887777@s.whatsapp.net',
    external_conversation_id: '5521988887777@s.whatsapp.net',
    ai_locked: true,
    stage_key: 'sales_human',
    revision: 2,
    state: {
      temperature: 'warm',
      intent: 'buy',
      human_dispatch: { status: 'awaiting_business_hours' },
      business_hours: { is_open: false, next_opening: 'amanhã às 09:00' }
    }
  };

  // Morning event: store opens at 09:00, customer sends a follow up at 09:05
  const morningEvent = {
    id: 'evt-morning-2',
    channel_type: 'whatsapp',
    external_conversation_id: '5521988887777',
    created_at: '2026-10-17T09:05:00-03:00',
    direction: 'inbound',
    message_text: 'Bom dia! Aguardo o vendedor.',
    handoff: true,
    stage: 'Atendimento humano',
    raw_payload: {
      sales_lead_id: 'lead-1'
    }
  };

  // Project to Kanban
  const kanban = eventsToKanban(
    [nightEvent, morningEvent],
    'wesley_automoveis',
    [],
    null,
    [],
    [nightLead]
  );

  const columnsList = Array.isArray(kanban) ? kanban : kanban.columns;
  const humanColumn = columnsList.find(c => c.id === 'conversas_humanos' || c.id === 'sales_human' || c.id === 'com_humano');
  assert.ok(humanColumn, 'Sales human column must exist');
  const card = humanColumn.cards.find(c => c.salesLeadId === 'lead-1');
  assert.ok(card, 'Card must be in human column');
  assert.equal(card.salesAiLocked, true, 'AI must stay locked');
  assert.equal(card.salesTemperature, 'warm', 'Temperature must be preserved');
  console.log('✓ Scenario 6 passed: Lead remains locked in human queue across opening shift without reverting to AI.');
}

// ==========================================
// SCENARIO 7: Gemini failure or Guardrail Rejection Safe Recovery
// ==========================================
console.log('\n--- SCENARIO 7: Gemini failure or Guardrail Rejection Safe Recovery ---');
{
  const context = { tenant: { id: 'genesis-1' }, settings: { settings: genesisSettings } };
  const plan = {
    requests: [{ id: 'req_1', topic: 'price' }],
    next_requirement: 'customer_name'
  };

  // Gemini produces reply with unsupported price not in contract facts
  const generated = {
    primary_reply: 'A moto custa R$ 19.900,00 e a parcela é R$ 500,00',
    primary_facts: [{ id: 'official.product.price_cents', value: '2000000' }],
    response_contract: {
      answers: [{ request_id: 'req_1', excerpt: 'A moto custa R$ 19.900,00' }],
      requested_fields: [],
      facts: [],
      availability_asserted: false,
      assignment_confirmed: false,
      photo_sent: false
    }
  };

  // Guardrail must reject because of UNSUPPORTED_AMOUNT (1990000 and 50000)
  const audit = noria.salesValidatePrimaryDialogue(generated, plan, { active: true, next_field: 'customer_name' }, {});
  assert.equal(audit.status, 'needs_human_review', 'Guardrail must reject invalid reply');
  assert.ok(audit.issues.some(i => i.startsWith('UNSUPPORTED_AMOUNT')), 'Must flag unsupported amount');

  console.log('✓ Scenario 7 passed: valores sem prova são recusados e o turno vai para revisão');
}

// ==========================================
// SCENARIO 8: Reprocessing (Idempotency)
// ==========================================
console.log('\n--- SCENARIO 8: Reprocessing Idempotency ---');
{
  const event1 = {
    id: 'evt-dup-1',
    channel_type: 'whatsapp',
    external_conversation_id: '5521977776666',
    created_at: '2026-10-16T22:00:00-03:00',
    direction: 'inbound',
    message_text: 'Olá, quero mais informações',
    handoff: false,
    stage: 'Qualificação'
  };
  // Duplicate identical event arrived
  const event2 = { ...event1, id: 'evt-dup-1-replay' };

  const kanban = eventsToKanban(
    [event1, event2],
    'wesley_automoveis',
    [],
    null,
    [],
    []
  );

  const columnsList = Array.isArray(kanban) ? kanban : kanban.columns;
  let totalCards = 0;
  for (const col of columnsList) {
    totalCards += col.cards.filter(c => c.externalConversationId === '5521977776666').length;
  }
  assert.equal(totalCards, 1, 'Only exactly 1 card must exist for conversation despite duplicate incoming events');
  console.log('✓ Scenario 8 passed: Idempotency verified, exactly 1 card created.');
}

// ==========================================
// SCENARIO 9: Multi-tenant Isolation
// ==========================================
console.log('\n--- SCENARIO 9: Multi-tenant Isolation (Genesis vs Nubia) ---');
{
  // Test time: Saturday at 16:00 BRT
  // Genesis closes at 14:00 on Saturdays -> CLOSED
  // Nubia closes at 18:00 on Saturdays -> OPEN
  const saturdayAfternoon = new Date('2026-10-17T16:00:00-03:00');

  const genesisStatus = noria.tenantBusinessHoursStatus({ tenant: { id: 'genesis-1' }, settings: { settings: genesisSettings } }, saturdayAfternoon);
  const nubiaStatus = noria.tenantBusinessHoursStatus({ tenant: { id: 'nubia-1' }, settings: { settings: nubiaSettings } }, saturdayAfternoon);

  assert.equal(genesisStatus.is_open, false, 'Genesis must be closed on Saturday at 16:00');
  assert.equal(genesisStatus.next_opening.day_label, 'segunda-feira', 'Genesis reopens Monday (Sunday closed)');
  assert.equal(genesisStatus.next_opening.time, '09:00');

  assert.equal(nubiaStatus.is_open, true, 'Nubia must be OPEN on Saturday at 16:00');

  // Test Sunday at 10:00 BRT -> Both closed, but Nubia opens Monday at 08:00, Genesis Monday at 09:00
  const sundayMorning = new Date('2026-10-18T10:00:00-03:00');
  const genesisSunday = noria.tenantBusinessHoursStatus({ tenant: { id: 'genesis-1' }, settings: { settings: genesisSettings } }, sundayMorning);
  const nubiaSunday = noria.tenantBusinessHoursStatus({ tenant: { id: 'nubia-1' }, settings: { settings: nubiaSettings } }, sundayMorning);

  assert.equal(genesisSunday.is_open, false);
  assert.equal(nubiaSunday.is_open, false);
  assert.equal(genesisSunday.next_opening.time, '09:00', 'Genesis opens at 09:00 on Monday');
  assert.equal(nubiaSunday.next_opening.time, '08:00', 'Nubia opens at 08:00 on Monday');

  console.log('✓ Scenario 9 passed: Multi-tenant policies evaluated completely independently without leakage.');
}

// ==========================================
// SCENARIO 10: Controlled Ad Campaign Turn ("Olá! Posso ter mais informações sobre isso?")
// ==========================================
console.log('\n--- SCENARIO 10: Controlled Ad Campaign Turn & Anti-Silence Delivery Barrier ---');
{
  const adMessageText = 'Olá! Posso ter mais informações sobre isso?';
  const context = { tenant: { id: 'genesis-1' }, settings: { settings: genesisSettings } };

  // 1. Validate inbound message detection
  assert.equal(noria.salesIsCatalogPlaceholder(adMessageText), true, 'Must identify as ad/catalog placeholder');
  assert.equal(noria.salesContextDependentRequest(adMessageText), true, 'Must identify as context-dependent request');

  // 2. Real Product from genesis_inventory_vehicles:
  // price_cents = 1798000 (R$ 17.980,00), availability_verified = false (status: announced)
  const realCrosser = {
    id: 'yamaha|crosser|2023|',
    model: 'CROSSER',
    price_cents: 1798000,
    availability_verified: false,
    status: 'announced'
  };

  // 3. Regression: Dialogue Validator strictly rejects ungrounded Gemini draft
  const ungroundedGeminiDraft = {
    primary_reply: 'Olá! A Yamaha Crosser 150 2023 está disponível em nosso estoque por R$ 19.900,00. Como prefere negociar?',
    primary_facts: [{ id: 'official.product.price_cents', value: '1798000' }],
    response_contract: {
      answers: [{ request_id: 'req_1', excerpt: 'A Yamaha Crosser 150 2023 está disponível' }],
      requested_fields: [],
      facts: [],
      availability_asserted: true,
      assignment_confirmed: false,
      photo_sent: false
    }
  };
  const audit = noria.salesValidatePrimaryDialogue(
    ungroundedGeminiDraft,
    { requests: [{ id: 'req_1', topic: 'availability' }] },
    { active: false },
    { product: realCrosser, assigned: false, photo_sent: false }
  );
  assert.equal(audit.status, 'needs_human_review', 'Must reject ungrounded draft');
  assert.ok(audit.issues.includes('UNVERIFIED_PRODUCT_AVAILABILITY'));
  assert.ok(audit.issues.some(i => i.startsWith('UNSUPPORTED_AMOUNT')));

  console.log('✓ Scenario 10 passed: disponibilidade e preço sem prova são recusados');
}

