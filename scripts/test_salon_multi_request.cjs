// Motor do I&C Salon (n8n/sources/salon/salon_engine.js): vários pedidos pendentes na mesma conversa, um por pessoa atendida,
// e a IA nunca promete confirmação de um pedido que não foi gravado. Regressão João/Louzania/Ana Julia (2026-11-12).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const code = fs.readFileSync(path.join(__dirname, '../n8n/sources/salon/salon_engine.js'), 'utf8');
const execute = new AsyncFunction('$json', '$env', '$vars', '$getWorkflowStaticData', code);

const CHAT = '5511111111111@s.whatsapp.net';
const services = [
  { external_id: 'corte', name: 'Corte', category: 'Cabelo', description: 'Corte', price: 50, billing_unit: 'sessao', estimated_hours: 1 },
  { external_id: 'escova', name: 'Escova', category: 'Cabelo', description: 'Escova', price: 40, billing_unit: 'sessao', estimated_hours: 0.5 },
  { external_id: 'drenagem', name: 'Drenagem', category: 'Corpo', description: 'Drenagem', price: 90, billing_unit: 'sessao', estimated_hours: null },
];
const mode = {
  mode: 'operator_confirmation',
  received_template: 'Anotei, {nome}: {servicos}, {data}, às {hora}. A equipe vai confirmar.',
  confirmation_template: 'Confirmado.',
  slot_rejected_template: 'Indisponível.',
};
const CREATE = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Maria Silva|servico=Corte|data=2099-09-29|hora=10:00|status=pending_confirmation]';
const open = {
  id: 'a-open', status: 'pending_confirmation', title: 'Corte - Maria Silva', contact_name: 'Maria Silva', starts_at: '2099-09-29T13:00:00Z',
  created_at: '2099-01-01T00:00:00Z', updated_at: '2099-01-01T00:01:00Z',
  metadata: { services: ['Corte'], customer_name: 'Maria Silva', requested_date: '2099-09-29', requested_time: '10:00', request_version: 1 },
};

async function run({ response = CREATE, request = mode, extra = {}, appointments = [], history = [], texts = ['Quero marcar'],
  rpcError = null, suppression = {}, boundary = null, replaceBeforeWrite = null, oneOpenIndex = false, followUp,
  contentTypes = [], phoneCandidates = [], knownContacts = [], flyerSentBefore = false, mediaFails = false } = {}) {
  const calls = [], events = [], rpc = [], posted = [], patched = [], media = [];
  let sent = 0, sentText = '', generations = 0;
  const input = {
    tenant_id: 't-salon', tenant_slug: 'salon', remoteJid: CHAT, instance: 'salon',
    noria_client_policy: {
      contract: 'noria_policy_v2', tenant_id: 't-salon', tenant_slug: 'salon', profile: 'services_booking_v2', capability: 'standard',
      audio_enabled: false, scheduling_enabled: false, modules: { turn_pipeline: { contract: 'noria_turn_pipeline_v1' } },
    },
  };
  const environment = {
    SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'fake', GEMINI_ENABLED: 'true', GEMINI_API_KEY: 'fake',
    EVOLUTION_API_URL_SALON: 'https://evo.test', EVOLUTION_API_KEY_SALON: 'fake', EVOLUTION_INSTANCE_SALON: 'salon', NORIA_INGRESS_FORWARD_TOKEN_SALON: 'fake',
  };
  const settings = {
    whatsapp_processing_mode: 'conversation_core_v1', ai_model: 'gemini-2.5-flash-lite', ai_enabled: true, system_prompt: 'Atendente do salão',
    timezone: 'America/Sao_Paulo', gemini_daily_limit: 80, payment: { enabled: false }, ...extra,
  };
  if (request) settings.appointment_request = request;
  const httpRequest = async ({ method, url, body }) => {
    const u = new URL(url); calls.push({ method, url, body });
    if (u.hostname === 'evo.test' && u.pathname.startsWith('/message/sendMedia/')) {
      if (mediaFails) throw new Error('Request failed with status code 500');
      media.push(body); return { key: { id: 'media-1' } };
    }
    if (u.hostname === 'evo.test') { sent++; sentText = body.text; return { key: { id: 'sent-1' } }; }
    if (u.hostname === 'generativelanguage.googleapis.com') {
      const text = Array.isArray(response) ? response[generations++] : response;
      return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }], usageMetadata: {} };
    }
    assert.equal(u.hostname, 'db.test');
    const table = u.pathname.split('/').at(-1);
    if (table === 'magia_turn_suppression_status') return { contract: 'noria_turn_lifecycle_v1', evidence: suppression };
    if (table === 'magia_gemini_reserve') return { allowed: true };
    if (table === 'magia_gemini_release' || table === 'magia_gemini_commit') return {};
    if (table === 'contacts') {
      if (u.searchParams.has('metadata->>known_client')) { rpc.push({ name: 'contacts_known_client', phone: u.searchParams.get('phone') }); return knownContacts; }
      return [];
    }
    if (table === 'conversation_turn_queue') return [];
    if (table === 'magia_turn_lifecycle_status') return { ready: true, contract: 'noria_turn_lifecycle_v1' };
    if (table === 'magia_claim_turn') return { claimed: true, contract: 'noria_turn_lifecycle_v1', token: 'claim-1', boundary_id: boundary?.id || 'initial', messages: texts.map((text, i) => ({ event_id: 'e' + i, id: 'm' + i, text, name: 'Maria', received_at: '2026-11-06T12:00:00Z',
      ...(contentTypes[i] ? { raw: { content_type: contentTypes[i] } } : {}) })) };
    if (table === 'magia_exclusion_phone_candidates') { rpc.push({ name: table, body }); return phoneCandidates; }
    if (table === 'magia_begin_turn_delivery') return { id: 'delivery-attempt-1', delivery_attempt_id: 'delivery-attempt-1', dispatch_allowed: true, contract: 'noria_turn_lifecycle_v1' };
    if (table === 'magia_confirm_turn_delivery') return { confirmed: true, contract: 'noria_turn_lifecycle_v1' };
    if (table === 'magia_merge_channel_event_raw') return { applied: true };
    if (table === 'magia_commit_turn') return { committed: true, contract: 'noria_turn_lifecycle_v1' };
    if (table === 'magia_finish_turn') return { finished: true, contract: 'noria_turn_lifecycle_v1', outcome: body.p_outcome };
    if (table === 'magia_fail_turn') return { finished: true, contract: 'noria_turn_lifecycle_v1', outcome: 'review' };
    if (table === 'magia_upsert_appointment_request') {
      rpc.push({ name: table, body });
      if (rpcError) throw Object.assign(new Error('Request failed with status code 400'), { response: { data: { message: rpcError } } });
      return { appointment: { id: 'a-new', status: 'pending_confirmation', contact_name: body.p_contact, starts_at: body.p_starts_at, metadata: { ...body.p_details, request_version: 1 } }, created: true };
    }
    if (table === 'magia_cancel_appointment_request') { rpc.push({ name: table, body }); return { cancelled: true }; }
    if (table === 'tenants') return [{ id: 't-salon', slug: 'salon', status: 'active', name: 'Salão' }];
    if (table === 'tenant_settings') return [{ timezone: 'America/Sao_Paulo', settings }];
    if (table === 'ai_agents') return [{ model: 'gemini-2.5-flash-lite', max_tokens: 500, temperature: 0.45 }];
    if (table === 'channels') return [{ external_id: 'salon' }];
    if (table === 'tenant_service_catalog' || table === 'search_tenant_service_catalog') return services;
    if (table === 'channel_events') {
      if (method === 'PATCH' || method === 'POST') { events.push(body); return [{ id: 'out' }]; }
      // flyerSentBefore: true é um envio anterior nesta sessão; um número diz quantos.
      if (u.searchParams.get('service') === 'eq.assistant_flyer') {
        return Array.from({ length: Number(flyerSentBefore) || 0 }, (_, i) => ({ id: 'flyer-antes-' + i }));
      }
      if (u.searchParams.get('or') === '(ai_provider.is.null,ai_provider.neq.buffer)') return [...history];
      if (boundary && u.searchParams.get('or')?.includes('service.eq.conversation_closed')) return [boundary];
      return [];
    }
    if (table === 'appointments') {
      if (method === 'PATCH' && body.status === 'payment_reported') {
        const target = appointments.find(a => u.searchParams.get('id') === 'eq.' + a.id && u.searchParams.get('status') === 'eq.' + a.status);
        if (!target) return [];
        patched.push(body);
        return [{ ...target, ...body }];
      }
      if (method === 'PATCH') {
        if (replaceBeforeWrite) appointments = replaceBeforeWrite;
        const target = appointments.find(a => a.status === 'pending_confirmation'
          && u.searchParams.get('id') === 'eq.' + a.id && u.searchParams.get('updated_at') === 'eq.' + a.updated_at
          && u.searchParams.get('metadata->>request_version') === 'eq.' + a.metadata.request_version
          && !a.metadata.confirmation_state);
        if (!target) return [];
        patched.push(body);
        return [{ ...target, ...body }];
      }
      if (method === 'POST') {
        if (replaceBeforeWrite) {
          appointments = replaceBeforeWrite;
          if (body.status === 'pending_confirmation' && appointments.some(a => a.status === 'pending_confirmation')) {
            throw Object.assign(new Error('Request failed with status code 409'), {
              response: { data: { code: '23505', message: 'duplicate key violates unique constraint "appointments_one_open_request_idx"' } },
            });
          }
        }
        // Simula o índice appointments_one_open_request_idx ainda aplicado no banco.
        if (oneOpenIndex && body.status === 'pending_confirmation' && appointments.some(a => a.status === 'pending_confirmation')) {
          throw Object.assign(new Error('Request failed with status code 409'), {
            response: { data: { code: '23505', message: 'duplicate key violates unique constraint "appointments_one_open_request_idx"' } },
          });
        }
        posted.push(body);
        return [{ id: 'a-new-' + posted.length, ...body }];
      }
      if (u.searchParams.get('status') === 'eq.pending_confirmation') return appointments.filter(a => a.status === 'pending_confirmation');
      if (u.searchParams.has('created_at')) return appointments.filter(a => a.created_at > u.searchParams.get('created_at').slice(3));
      return appointments;
    }
    throw Error('Unexpected ' + method + ' ' + u.pathname);
  };
  const usage = {};
  // followUp simula o seguimento que o adaptador do salão entrega ao motor depois de um registro.
  const helpers = followUp === undefined ? { httpRequest } : { httpRequest, salonCreationFollowUp: () => followUp };
  const result = await execute.call({ helpers }, input, environment, {}, () => usage);
  const prompt = JSON.stringify(calls.find(c => c.url.includes('generateContent'))?.body || {});
  return { result: result.json, calls, events, rpc, posted, patched, sent, sentText, prompt, media };
}

const contextual = { ...mode, team_review_control: 'manual_reply', reply_mode: 'contextual',
  updated_template: 'Pedido atualizado para {servicos}, {hora}. A equipe ainda vai confirmar.' };
const mother = { id: 'mae', status: 'pending_confirmation', title: 'Corte - Louzania Santos', contact_name: 'Louzania Santos', starts_at: '2099-09-29T13:00:00Z',
  created_at: '2099-01-01T00:00:00Z', updated_at: '2099-01-01T00:01:00Z',
  metadata: { services: ['Corte'], customer_name: 'Louzania Santos', requested_date: '2099-09-29', requested_time: '10:00', request_version: 1,
    request_key: 'turn:anterior', first_visit: 'sim' } };
const second = { ...mother, id: 'namorada', title: 'Escova - Ana Julia Souza', contact_name: 'Ana Julia Souza', created_at: '2099-01-02T00:00:00Z',
  metadata: { ...mother.metadata, services: ['Escova'], customer_name: 'Ana Julia Souza', first_visit: null } };
const girlfriend = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Ana Julia Souza|servicos=Escova|data=2099-09-30|hora=15:00|status=pending_confirmation]';

test('vários serviços somam a duração do catálogo; sem duração cadastrada o fim fica vazio e a da tag é ignorada', async () => {
  const tag = extra => 'Ok [ACAO: CRIAR_AGENDAMENTO|nome=Maria Silva|' + extra + '|data=2099-09-29|hora=10:00|status=pending_confirmation]';
  const two = (await run({ request: contextual, response: tag('servicos=Corte;Escova|profissional=Ana') })).posted[0];
  assert.deepEqual(two.metadata.services, ['Corte', 'Escova']);
  assert.equal(two.metadata.professional, 'Ana');
  assert.equal(Date.parse(two.ends_at) - Date.parse(two.starts_at), 90 * 60000);
  const unknown = (await run({ request: contextual, response: tag('servicos=Drenagem|duracao=45') })).posted[0];
  assert.equal(unknown.ends_at, null);
});

test('serviço fora do catálogo: nada é gravado, o registro diz qual nome não bateu e sai o texto do tenant', async () => {
  const r = await run({ request: { ...contextual, missing_details_template: 'TPL dados do pedido' },
    response: '[ACAO: CRIAR_AGENDAMENTO|nome=Maria Silva|servicos=Corte cabelo;Escova|data=2099-09-29|hora=10:00|status=pending_confirmation]' });
  assert.deepEqual(r.posted, []);
  assert.equal(r.sentText, 'TPL dados do pedido');
  const failed = r.events.find(e => e.raw_payload?.appointment_request)?.raw_payload.appointment_request.failed;
  assert.match(failed, /^Invalid appointment details: unknown_services=Corte cabelo\s*$/);
});

// 21/12/2026, Arte Bronze: "pode ser segunda, mesmo horário" virou pedido para as 15:02, a hora do relógio naquele instante.
test('hora do relógio nunca vira hora do pedido: nada é gravado e a resposta pergunta o horário', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T18:02:40Z') });
  const tag = hour => '[ACAO: CRIAR_AGENDAMENTO|nome=Cristina Souza|servicos=Corte|data=2026-12-28|hora=' + hour + '|status=pending_confirmation]';
  for (const hour of ['15:02', '14:58']) {
    const r = await run({ request: contextual, texts: ['Pode ser segunda, mesmo horário'], response: [tag(hour), 'Qual horário você prefere na segunda?'] });
    assert.deepEqual(r.posted, [], hour);
    assert.equal(r.sentText, 'Qual horário você prefere na segunda?');
    assert.match(r.events.find(e => e.raw_payload?.appointment_request)?.raw_payload.appointment_request.failed, /clock_time/);
    assert.match(JSON.stringify(r.calls.filter(c => c.url.includes('generateContent')).at(-1).body), /pergunte qual horário/);
    assert.equal(r.events.some(e => e.handoff === true), false);
  }
  // Hora redonda, ou quebrada mas longe do relógio, foi dita pela pessoa: grava.
  for (const hour of ['15:00', '10:15', '17:42']) {
    assert.equal((await run({ request: contextual, response: tag(hour) })).posted.length, 1, hour);
  }
});

// 21 e 23/12/2026, Arte Bronze: quatro pedidos com "amanhã" dito perto da meia-noite foram gravados um dia depois do pedido.
test('"amanhã" na virada do dia: mensagem de outro dia leva a data em que foi dita e de madrugada é o dia que está começando', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-23T03:09:00Z') });
  const history = [
    { id: 'c1', direction: 'inbound', sender_type: 'contact', message_text: 'Tem vaga amanhã', raw_payload: {}, created_at: '2026-12-23T02:56:00Z' },
    { id: 'c2', direction: 'inbound', sender_type: 'contact', message_text: 'Máquina express', raw_payload: {}, created_at: '2026-12-23T03:01:00Z' },
  ];
  const night = await run({ request: contextual, texts: ['Simone Arruda'], history, response: 'Qual dia?' });
  assert.match(night.prompt, /Tem vaga amanhã\\n\\n\[Contexto interno - mensagem de 2026-12-22, em que amanhã é 2026-12-23\]/);
  assert.doesNotMatch(night.prompt, /Máquina express\\n\\n\[Contexto interno - mensagem de/);
  assert.match(night.prompt, /Agora é madrugada.*o dia que está começando, 2026-12-23 \(quarta-feira\)\. Só use 2026-12-24 \(quinta-feira\) se/);
  assert.doesNotMatch(night.prompt, /sem pedir a data novamente/);
  t.mock.timers.setTime(Date.parse('2026-12-23T13:00:00Z'));
  // Dito à 0h01 e continuado às 10h do mesmo dia: "amanhã" ali era hoje.
  const later = await run({ request: contextual, texts: ['Simone Arruda'], history, response: 'Qual horário?' });
  assert.match(later.prompt, /Máquina express\\n\\n\[Contexto interno - mensagem de 2026-12-23, em que amanhã é 2026-12-23\]/);
  const sameDay = { ...history[1], created_at: '2026-12-23T12:30:00Z' };
  const day = await run({ request: contextual, texts: ['Pode ser amanhã'], history: [sameDay], response: 'Qual horário?' });
  assert.doesNotMatch(day.prompt, /Contexto interno - mensagem de/);
  assert.doesNotMatch(day.prompt, /Agora é madrugada/);
  assert.match(day.prompt, /sem pedir a data novamente/);
});

test('a instrução lista os nomes exatos do catálogo para o campo servicos', async () => {
  const r = await run({ request: contextual, response: 'Qual horário você prefere?' });
  assert.match(r.prompt, /servicos.*somente nomes exatos[^\n]*Corte; Escova; Drenagem/);
});

test('pedido que mudou depois da leitura não é sobrescrito nem cancelado: a equipe assume', async () => {
  const cancel = 'Tudo bem, retirei. [ACAO: CANCELAR_PEDIDO|pedido=a-open|nome=Maria Silva]';
  const explained = 'A equipe vai conferir esse pedido com você.';
  const replaced = { ...open, updated_at: '2099-01-01T00:09:00Z', metadata: { ...open.metadata, request_version: 2 } };
  const sending = { ...open, metadata: { ...open.metadata, confirmation_state: 'sending' } };
  for (const input of [
    { appointments: [open], replaceBeforeWrite: [replaced], response: [cancel, explained] },
    { appointments: [sending], response: [cancel, explained] },
    { replaceBeforeWrite: [open], response: [CREATE, explained] },
  ]) {
    const r = await run({ request: contextual, ...input });
    assert.deepEqual(r.posted, []); assert.deepEqual(r.patched, []);
    assert.equal(r.sentText, explained);
    assert.ok(r.events.some(e => e.handoff === true && e.raw_payload?.appointment_request?.failed));
  }
});

test('modelo de recibo ausente ou com variável desconhecida nunca chega à pessoa: a equipe assume', async () => {
  const missing = await run({ request: { ...contextual, received_template: '' } });
  assert.deepEqual(missing.posted, []);
  const wrong = await run({ request: { ...contextual, received_template: 'Oi {apelido}' } });
  assert.doesNotMatch(wrong.sentText, /\{apelido\}/);
  for (const r of [missing, wrong]) assert.ok(r.events.some(e => e.handoff === true));
});

test('agradecimento com a tag do pedido repetida: o pedido não muda e o Gemini responde sem repetir o recibo', async () => {
  const receipt = 'Anotei, Maria Silva: Corte, 10:00.';
  const r = await run({ request: contextual, appointments: [open], texts: ['Muito obrigado'],
    history: [{ direction: 'outbound', message_text: receipt }], response: [CREATE, receipt, 'Por nada!'] });
  assert.equal(r.sentText, 'Por nada!');
  assert.equal(r.sent, 1);
  assert.deepEqual(r.posted, []); assert.deepEqual(r.patched, []);
});

test('mensagem manual da equipe impede o envio automático seguinte', async () => {
  for (const origin of ['noria', 'whatsapp']) {
    const r = await run({ request: contextual, suppression: { human_control: { kind: 'human_control', event_id: 'manual-' + origin } } });
    assert.equal(r.sent, 0);
    assert.ok(!r.calls.some(c => c.url.includes('generateContent')));
  }
});

test('resposta só com pedido de atendente envia o aviso de encaminhamento, nunca texto vazio', async () => {
  const r = await run({ request: contextual, response: '[HUMANO_SOLICITADO]' });
  assert.equal(r.sent, 1);
  assert.ok(r.sentText.trim());
});

test('pedido para outra pessoa na mesma conversa é gravado como novo pedido e não toca o pendente', async () => {
  const r = await run({ request: contextual, appointments: [mother], response: girlfriend, texts: ['Agora para minha namorada Ana Julia Souza'] });
  assert.equal(r.result.ok, true, JSON.stringify(r.result));
  assert.equal(r.posted.length, 1);
  assert.deepEqual(r.patched, []);
  const row = r.posted[0];
  assert.equal(row.tenant_id, 't-salon');
  assert.equal(row.external_conversation_id, CHAT);
  assert.equal(row.status, 'pending_confirmation');
  assert.equal(row.contact_name, 'Ana Julia Souza');
  assert.deepEqual(row.metadata.services, ['Escova']);
  assert.equal(row.metadata.recipient_key, 'ana julia souza');
  assert.equal(row.metadata.request_version, 1);
  assert.equal(r.sentText, 'Anotei, Ana Julia Souza: Escova, quarta-feira, 30 de setembro, às 15:00. A equipe vai confirmar.');
  const saved = r.events.find(e => e.service === 'agendamento_pendente');
  assert.ok(saved, 'evento do pedido');
  assert.notEqual(saved.handoff, true);
});

test('o contexto do modelo lista todos os pedidos pendentes com id e pessoa atendida', async () => {
  const r = await run({ request: contextual, appointments: [mother, second], texts: ['Obrigado'], response: 'De nada!' });
  assert.match(r.prompt, /pedidos_pendentes/);
  assert.ok(r.prompt.includes('mae') && r.prompt.includes('namorada'));
  assert.ok(r.prompt.includes('Ana Julia Souza') && r.prompt.includes('Louzania Santos'));
});

test('no Salon alterar nunca grava: com vários pendentes a equipe assume e nenhum pedido muda', async () => {
  const r = await run({ request: contextual, appointments: [mother, second], response: 'Ok [ACAO: ATUALIZAR_PEDIDO|pedido=namorada|hora=11:00]' });
  assert.deepEqual(r.patched, []);
  assert.deepEqual(r.posted, []);
  assert.ok(r.events.some(e => e.handoff === true && e.raw_payload?.explicit_handoff));
});

test('cliente desiste de um pedido ainda não confirmado: só esse pedido é cancelado e a IA segue no atendimento', async () => {
  const r = await run({ request: contextual, appointments: [mother, second], texts: ['Não quero mais marcar pra minha mãe'],
    response: 'Tudo bem, tirei o pedido da sua mãe. Quer seguir com o da Ana Julia? [ACAO: CANCELAR_PEDIDO|pedido=mae|nome=Louzania Santos]' });
  assert.deepEqual(r.posted, []);
  assert.equal(r.patched.length, 1);
  assert.equal(r.patched[0].status, 'cancelled');
  assert.equal(r.patched[0].metadata.customer_name, 'Louzania Santos');
  assert.equal(r.patched[0].metadata.cancel_reason, 'customer_cancelled');
  assert.ok(!r.events.some(e => e.handoff === true), 'sem passar para a equipe');
  assert.equal(r.sentText, 'Tudo bem, tirei o pedido da sua mãe. Quer seguir com o da Ana Julia?');
});

test('segundo pedido para a mesma pessoa não vira novo registro', async () => {
  const sameName = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Louzania Santos|servicos=Escova|data=2099-09-30|hora=15:00|status=pending_confirmation]';
  const r = await run({ request: contextual, appointments: [mother], response: [sameName, 'Vou pedir à equipe para ajustar esse pedido.'] });
  assert.deepEqual(r.posted, []);
  assert.deepEqual(r.patched, []);
});

// Em 25/12 havia 113 pedidos com horário já passado e ainda pendentes. Quem voltasse a pedir horário caía em "mudança do pedido
// aberto": o pedido novo não era gravado. O vencido sai do contexto e a linha dele recebe o pedido novo (índice de um por pessoa).
const expired = { ...mother, id: 'vencido', starts_at: '2020-09-29T13:00:00Z', notes: 'Cliente pediu mudar para 30/09 às 15:00',
  metadata: { ...mother.metadata, requested_date: '2020-09-29', professional: 'Ana', requested_change: { date: '2020-09-30', time: '15:00' } } };
const comeback = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Louzania Santos|servicos=Escova|data=2099-09-30|hora=15:00|status=pending_confirmation]';

test('pedido vencido da mesma pessoa: o pedido novo é gravado na mesma linha, sem herdar o antigo nem passar para a equipe', async () => {
  const r = await run({ request: contextual, appointments: [expired], response: comeback, texts: ['Quero escova dia 30 às 15h'] });
  assert.equal(r.result.ok, true, JSON.stringify(r.result));
  assert.deepEqual(r.posted, [], 'o índice só admite um pedido pendente por pessoa');
  assert.equal(r.patched.length, 1);
  const row = r.patched[0];
  assert.equal(row.starts_at, '2099-09-30T18:00:00.000Z');
  assert.deepEqual(row.metadata.services, ['Escova']);
  assert.equal(row.metadata.request_version, 2, 'a versão avança: confirmação antiga da equipe não vale para o pedido novo');
  assert.equal(row.metadata.professional, null);
  assert.equal(row.metadata.first_visit, null);
  assert.equal(row.metadata.requested_change, undefined);
  assert.equal(row.notes, null);
  assert.ok(Date.parse(row.created_at) > Date.parse('2026-01-01'), 'é um pedido de agora: encerramento antigo da conversa não o esconde');
  assert.ok(!r.events.some(e => e.handoff === true));
  assert.equal(r.sentText, 'Anotei, Louzania Santos: Escova, quarta-feira, 30 de setembro, às 15:00. A equipe vai confirmar.');
});

test('pedido vencido não aparece para a IA como pendente nem prende o card em "Aguardando confirmação"', async () => {
  const r = await run({ request: contextual, appointments: [expired], texts: ['Vocês têm estacionamento?'], response: 'Temos sim!' });
  assert.ok(!r.prompt.includes('Louzania Santos'));
  assert.ok(!r.events.some(e => e.stage === 'Aguardando confirmação'));
});

test('pedido vencido de outra pessoa não é tocado', async () => {
  const r = await run({ request: contextual, appointments: [expired], response: girlfriend });
  assert.deepEqual(r.patched, []);
  assert.equal(r.posted.length, 1);
});

test('data sem ano na virada: janeiro é o próximo; data recém-passada continua passada', () => {
  const text = code.replace(/\r\n/g, '\n');
  const start = text.indexOf('\nfunction appointmentYearForDate(');
  assert.ok(start >= 0 && text.indexOf('\nfunction parseAppointmentStartAt(') > start);
  const source = text.slice(start, text.indexOf('\n}\n', text.indexOf('\nfunction parseAppointmentStartAt(')) + 3);
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [FakeDate.now()])); }
    static now() { return Date.parse('2026-12-25T15:00:00Z'); }
  }
  const parse = new Function('Date', 'normalizeText', 'tenantTimeZone', 'isoDateInTenantTimezone', source + ';return parseAppointmentStartAt')(
    FakeDate, value => String(value || '').toLowerCase(), () => 'America/Sao_Paulo', () => '');
  assert.equal(parse('05/01', '10:00'), '2027-01-05T13:00:00.000Z');
  assert.equal(parse('30/12', '10:00'), '2026-12-30T13:00:00.000Z');
  assert.equal(parse('20/12', '10:00'), '2026-12-20T13:00:00.000Z');
  assert.equal(parse('05/01/2026', '10:00'), '2026-01-05T13:00:00.000Z', 'ano escrito vale como foi escrito');
});

// Erro de 21/12 (Mariana e Carla, Arte Bronze): a cliente corrigiu só o dia do pedido aberto e o modelo emitiu CRIAR em vez
// de ATUALIZAR. O prompt do tenant deixa mudança de pedido já enviado para a equipe, então o motor não altera o pedido. Os
// defeitos eram outros: o card ficava sem a data nova e a resposta voltava a perguntar o dia que a cliente acabara de dar.
test('mesma pessoa e mesmo serviço com outro dia ou hora: o pedido não muda, a mudança pedida é anotada no card e a equipe assume', async () => {
  const sameService = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Louzania Santos|servicos=Corte|data=2099-09-30|hora=15:00|status=pending_confirmation]';
  const reply = 'Anotei o seu pedido para a quarta-feira, às 15:00; a equipe confirma por aqui.';
  const r = await run({ request: contextual, appointments: [mother], response: [sameService, reply], texts: ['Na verdade pode ser dia 30 às 15h'] });
  assert.equal(r.result.ok, true, JSON.stringify(r.result));
  assert.deepEqual(r.posted, [], 'não cria um segundo pedido');
  assert.equal(r.patched.length, 1, 'só a anotação');
  const note = r.patched[0];
  assert.equal(note.metadata.requested_date, '2099-09-29', 'o dia reservado não muda');
  assert.equal(note.metadata.requested_time, '10:00', 'a hora reservada não muda');
  assert.equal(note.metadata.request_version, 1, 'a versão do pedido não muda');
  assert.equal(note.status, undefined, 'o pedido segue pendente');
  assert.equal(note.starts_at, undefined, 'o horário do pedido não é tocado');
  assert.equal(note.notes, 'Cliente pediu mudar para 30/09 às 15:00');
  assert.equal(note.metadata.requested_change.date, '2099-09-30');
  assert.equal(note.metadata.requested_change.time, '15:00');
  assert.ok(r.events.some(e => e.handoff === true && e.ai_error === 'appointment_not_created'), 'a equipe assume, como a política do tenant');
  assert.deepEqual(r.events.find(e => e.raw_payload?.requested_change)?.raw_payload.requested_change, { noted: true, date: '2099-09-30', time: '15:00' });
  const instruction = JSON.stringify(r.calls.filter(c => c.url.includes('generateContent')).at(-1).body);
  assert.match(instruction, /pedido de mudança foi anotado para a equipe/);
  assert.match(instruction, /30\/09 às 15:00/, 'a resposta recebe o dia e a hora que a pessoa pediu');
  assert.match(instruction, /sem perguntar de novo/);
});

test('a anotação preserva as notas que a equipe já escreveu e não se repete', async () => {
  const sameService = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Louzania Santos|servicos=Corte|data=2099-09-30|hora=15:00|status=pending_confirmation]';
  const withNotes = { ...mother, notes: 'Cliente alérgica a ácido' };
  const r = await run({ request: contextual, appointments: [withNotes], response: [sameService, 'Anotei, a equipe confirma.'] });
  assert.equal(r.patched[0].notes, 'Cliente alérgica a ácido\nCliente pediu mudar para 30/09 às 15:00');
  const already = { ...mother, notes: 'Cliente pediu mudar para 30/09 às 15:00' };
  const again = await run({ request: contextual, appointments: [already], response: [sameService, 'Anotei, a equipe confirma.'] });
  assert.equal(again.patched[0].notes, 'Cliente pediu mudar para 30/09 às 15:00');
});

test('falha ao anotar não derruba o turno: a equipe assume com o texto de correção padrão', async () => {
  const sameService = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Louzania Santos|servicos=Corte|data=2099-09-30|hora=15:00|status=pending_confirmation]';
  const busy = { ...mother, metadata: { ...mother.metadata, confirmation_state: 'sending' } };
  const r = await run({ request: contextual, appointments: [busy], response: [sameService, 'Não consegui registrar agora; a equipe foi avisada.'] });
  assert.deepEqual(r.patched, []);
  assert.ok(r.events.some(e => e.handoff === true && e.ai_error === 'appointment_not_created'));
  assert.ok(!r.events.some(e => e.raw_payload?.requested_change));
  assert.doesNotMatch(JSON.stringify(r.calls.filter(c => c.url.includes('generateContent')).at(-1).body), /pedido de mudança foi anotado/);
});

test('mesma pessoa com serviço diferente continua indo para a equipe, sem anotar mudança nem alterar o pedido aberto', async () => {
  const otherService = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Louzania Santos|servicos=Escova|data=2099-09-30|hora=15:00|status=pending_confirmation]';
  const r = await run({ request: contextual, appointments: [mother], response: [otherService, 'Vou pedir à equipe para ajustar esse pedido.'] });
  assert.deepEqual(r.posted, []);
  assert.deepEqual(r.patched, []);
  assert.ok(r.events.some(e => e.handoff === true && e.ai_error === 'appointment_not_created'));
});

test('pedido gravado: o seguimento do adaptador sai depois do recibo', async () => {
  const followUp = 'E a sua mãe, qual é o nome completo dela?';
  const r = await run({ request: contextual, appointments: [mother], response: girlfriend, texts: ['Agora para minha namorada Ana Julia Souza'], followUp });
  assert.equal(r.sentText, 'Anotei, Ana Julia Souza: Escova, quarta-feira, 30 de setembro, às 15:00. A equipe vai confirmar.\n\n' + followUp);
});

test('gravação que falha: o seguimento do adaptador não sai', async () => {
  const reply = 'Não consegui registrar agora; a equipe foi avisada para falar com você.';
  const r = await run({ request: contextual, appointments: [mother], oneOpenIndex: true, response: [girlfriend, reply],
    texts: ['Agora para minha namorada Ana Julia Souza'], followUp: 'E a sua mãe, qual é o nome completo dela?' });
  assert.equal(r.sentText, reply);
});

// Pedido da Thaís (Arte Bronze, 10/12): quem agenda num horário extra precisa ler o acréscimo. O texto é do tenant e o valor
// vem de surcharge_brl; o recibo é literal, então não depende da trava de preço nem da IA lembrar.
test('pedido em horário extra: o recibo leva o aviso do acréscimo configurado, antes do seguimento', async () => {
  const extraHours = { times: ['21:00'], surcharge_brl: 10, notice_template: 'Esse é um horário extra, com acréscimo de {taxa} no valor do serviço.' };
  const businessHours = { start: '07:00', end: '20:00', extra_hours: extraHours };
  const at = hora => `Certo [ACAO: CRIAR_AGENDAMENTO|nome=Maria Silva|servico=Corte|data=2099-09-29|hora=${hora}|status=pending_confirmation]`;
  const receipt = hora => `Anotei, Maria Silva: Corte, terça-feira, 29 de setembro, às ${hora}. A equipe vai confirmar.`;
  const notice = 'Esse é um horário extra, com acréscimo de R$ 10,00 no valor do serviço.';
  const texts = ['Pode ser às 21h, Maria Silva'];

  const extra = await run({ extra: { business_hours: businessHours }, response: at('21:00'), texts });
  assert.equal(extra.sentText, receipt('21:00') + '\n\n' + notice);
  const followUp = 'E a sua mãe, qual é o nome completo dela?';
  const followed = await run({ extra: { business_hours: businessHours }, response: at('21:00'), texts, followUp });
  assert.equal(followed.sentText, receipt('21:00') + '\n\n' + notice + '\n\n' + followUp);

  const normal = await run({ extra: { business_hours: businessHours }, response: at('10:00'), texts: ['Pode ser às 10h, Maria Silva'] });
  assert.equal(normal.sentText, receipt('10:00'), 'horário normal não leva aviso');
  for (const incomplete of [{ notice_template: undefined }, { surcharge_brl: undefined }]) {
    const r = await run({ extra: { business_hours: { ...businessHours, extra_hours: { ...extraHours, ...incomplete } } }, response: at('21:00'), texts });
    assert.equal(r.sentText, receipt('21:00'), 'sem texto ou sem valor, só o recibo');
  }
});

// Revisão do branch (07/12): seguimento que deixa algo para a equipe não pode sair sem a equipe ser avisada.
test('seguimento com marcação de transferência: recibo e texto sem a marcação, e a equipe é avisada sem tirar a conversa da IA', async () => {
  const followUp = 'Sobre o desconto da sua mãe, a equipe responde por aqui.';
  const r = await run({ request: contextual, appointments: [mother], response: girlfriend, texts: ['Agora para minha namorada Ana Julia Souza'],
    followUp: followUp + ' [HUMANO_SOLICITADO]' });
  assert.equal(r.sentText, 'Anotei, Ana Julia Souza: Escova, quarta-feira, 30 de setembro, às 15:00. A equipe vai confirmar.\n\n' + followUp);
  const saved = r.events.find(e => e.service === 'agendamento_pendente' && e.raw_payload?.appointment_request);
  assert.ok(saved, 'evento do pedido');
  assert.equal(saved.raw_payload.team_review_requested, true);
  assert.notEqual(saved.handoff, true);
});

test('seguimento vazio: só o recibo, como antes', async () => {
  const r = await run({ request: contextual, appointments: [mother], response: girlfriend, texts: ['Agora para minha namorada Ana Julia Souza'], followUp: '' });
  assert.equal(r.sentText, 'Anotei, Ana Julia Souza: Escova, quarta-feira, 30 de setembro, às 15:00. A equipe vai confirmar.');
});

test('gravação que falha nunca é anunciada: o modelo recebe ordem de não prometer confirmação e a equipe é avisada', async () => {
  // Banco ainda com o índice de um pedido aberto por conversa: o segundo pedido não é gravado.
  const reply = 'Não consegui registrar agora; a equipe foi avisada para falar com você.';
  const r = await run({ request: contextual, appointments: [mother], oneOpenIndex: true,
    response: [girlfriend, reply], texts: ['Agora para minha namorada Ana Julia Souza'] });
  assert.deepEqual(r.posted, []);
  assert.deepEqual(r.patched, []);
  assert.equal(r.sentText, reply);
  const generations = r.calls.filter(c => c.url.includes('generateContent')).map(c => JSON.stringify(c.body));
  const correction = generations.at(-1);
  assert.match(correction, /nada foi gravado/i);
  assert.match(correction, /não diga[^"]*equipe vai confirmar/i);
  assert.doesNotMatch(correction, /explicar com naturalidade o que a equipe vai verificar/);
  const failed = r.events.find(e => e.raw_payload?.appointment_request?.failed);
  assert.ok(failed, 'falha registrada no evento');
  assert.equal(failed.handoff, true);
});

test('resposta de correção que ainda traz tag de agendamento cai no texto de erro do tenant', async () => {
  const r = await run({ request: { ...contextual, processing_error_template: 'Tive um problema aqui. A equipe continua com você.' },
    appointments: [mother], oneOpenIndex: true,
    response: [girlfriend, 'A equipe vai confirmar! [ACAO: CRIAR_AGENDAMENTO|nome=Ana Julia Souza|servicos=Escova|data=2099-09-30|hora=15:00|status=pending_confirmation]'] });
  assert.deepEqual(r.posted, []);
  assert.doesNotMatch(r.sentText, /ACAO|vai confirmar/);
});

test('primeira_vez só vale com sim ou não e não passa de uma pessoa para outra', async () => {
  const withVisit = value => 'Ok [ACAO: CRIAR_AGENDAMENTO|nome=Ana Julia Souza|servicos=Escova|data=2099-09-30|hora=15:00|primeira_vez=' + value + '|status=pending_confirmation]';
  const unknown = await run({ request: contextual, appointments: [mother], response: withVisit('talvez') });
  assert.equal(unknown.posted[0].metadata.first_visit, null);
  const none = await run({ request: contextual, appointments: [mother], response: girlfriend });
  assert.equal(none.posted[0].metadata.first_visit, null, 'a primeira visita da mãe não é herdada pela namorada');
  const no = await run({ request: contextual, appointments: [mother], response: withVisit('não') });
  assert.equal(no.posted[0].metadata.first_visit, 'não');
  const yes = await run({ request: contextual, appointments: [mother], response: withVisit('Sim') });
  assert.equal(yes.posted[0].metadata.first_visit, 'sim');
});

test('tag de criação sem status (a IA omitiu o campo) grava o pedido pendente em vez de erro (regressão 13/11 "João Victor")', async () => {
  const noStatus = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=João Victor Santos|servicos=Corte|data=2099-09-30|hora=11:00]';
  const r = await run({ request: contextual, response: noStatus, texts: ['João Victor Santos'] });
  assert.equal(r.posted.length, 1, JSON.stringify(r.events.map(e => e.raw_payload?.appointment_request)));
  assert.equal(r.posted[0].status, 'pending_confirmation');
  // Status explícito diferente de pendente continua inválido: só a equipe confirma.
  const confirmed = await run({ request: contextual, response: noStatus.replace(']', '|status=confirmed]'), texts: ['João Victor Santos'] });
  assert.deepEqual(confirmed.posted, []);
});

test('catálogo completo: categorias em negrito do WhatsApp e um serviço por linha, vindos do banco', async () => {
  const r = await run({ request: contextual, response: 'Claro, aqui estão todos os nossos serviços! [CATALOGO_COMPLETO]', texts: ['Quero a lista completa'] });
  assert.match(r.sentText, /^Claro, aqui estão todos os nossos serviços!/);
  assert.match(r.sentText, /\*Cabelo\*\n• Corte\n• Escova/);
  assert.match(r.sentText, /\*Corpo\*\n• Drenagem/);
  assert.doesNotMatch(r.sentText, /CATALOGO_COMPLETO/);
});

test('regras do motor: formato único da tag com campos opcionais, cancelamento de pedido pendente e humano sem contradizer o prompt', async () => {
  const r = await run({ request: contextual, appointments: [mother], texts: ['Oi'], response: 'Oi!' });
  assert.match(r.prompt, /CRIAR_AGENDAMENTO\|nome=NOME COMPLETO\|servicos=SERVICO 1;SERVICO 2\|data=AAAA-MM-DD\|hora=HH:MM\|profissional=NOME\|primeira_vez=sim\|status=pending_confirmation/);
  assert.match(r.prompt, /CANCELAR_PEDIDO\|pedido=ID_DO_PEDIDO/);
  assert.doesNotMatch(r.prompt, /Use humano apenas para reclama/);
  assert.doesNotMatch(r.prompt, /HH:mm/);
});

test('cancelamento nunca atinge o pedido de outra pessoa (regressão Gemini real: cancelou a namorada ao desistir da mãe)', async () => {
  const onlyGirlfriend = [second];
  for (const tag of ['[ACAO: CANCELAR_PEDIDO|pedido=mae|nome=Louzania Santos]', '[ACAO: CANCELAR_PEDIDO|pedido=namorada|nome=Louzania Santos]',
    '[ACAO: CANCELAR_PEDIDO|pedido=id-inexistente]']) {
    const reply = 'Não encontrei pedido pendente da sua mãe por aqui. Posso ajudar com outra coisa?';
    const r = await run({ request: contextual, appointments: onlyGirlfriend, texts: ['Não quero mais marcar pra minha mãe'],
      response: ['Já retirei o pedido da sua mãe. ' + tag, reply] });
    assert.deepEqual(r.patched, [], tag);
    assert.doesNotMatch(r.sentText, /retirei/i, tag);
    assert.ok(!r.events.some(e => e.handoff === true), 'sem pedido para retirar não é caso da equipe: ' + tag);
    const generations = r.calls.filter(c => c.url.includes('generateContent')).map(c => JSON.stringify(c.body));
    assert.match(generations.at(-1), /não há pedido pendente/i, tag);
  }
  // Nome da tag igual ao da pessoa do pedido: cancela normalmente.
  const ok = await run({ request: contextual, appointments: onlyGirlfriend, texts: ['Não quero mais o da Ana Julia'],
    response: 'Tudo bem, retirei o pedido da Ana Julia. [ACAO: CANCELAR_PEDIDO|pedido=namorada|nome=Ana Julia Souza]' });
  assert.equal(ok.patched.length, 1);
  assert.equal(ok.patched[0].status, 'cancelled');
});

test('regras do motor: cancelamento leva o nome de quem seria atendida no pedido', async () => {
  const r = await run({ request: contextual, appointments: [mother], texts: ['Oi'], response: 'Oi!' });
  assert.match(r.prompt, /CANCELAR_PEDIDO\|pedido=ID_DO_PEDIDO\|nome=NOME/);
});

test('sobrenome informado depois do pedido completa o nome do mesmo pedido, sem novo registro nem equipe (regressão Gemini real)', async () => {
  const partial = { ...mother, id: 'joao', title: 'Corte - João Victor', contact_name: 'João Victor',
    metadata: { ...mother.metadata, services: ['Corte'], customer_name: 'João Victor', recipient_key: 'joao victor', first_visit: null } };
  const fuller = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=João Victor Santos|servicos=Corte|data=2099-09-29|hora=10:00|status=pending_confirmation]';
  const r = await run({ request: contextual, appointments: [partial], response: fuller, texts: ['João Victor Santos'] });
  assert.deepEqual(r.posted, []);
  assert.equal(r.patched.length, 1, JSON.stringify(r.events.map(e => e.raw_payload?.appointment_request)));
  assert.equal(r.patched[0].contact_name, 'João Victor Santos');
  assert.equal(r.patched[0].metadata.recipient_key, 'joao victor santos');
  assert.ok(!r.events.some(e => e.handoff === true));
  // Outro horário com nome mais longo não é "completar nome": continua sendo alteração (equipe).
  const otherSlot = fuller.replace('hora=10:00', 'hora=15:00');
  const changed = await run({ request: contextual, appointments: [partial], response: [otherSlot, 'Vou pedir para a equipe ajustar.'], texts: ['João Victor Santos às 15'] });
  assert.ok(!changed.patched.some(p => p.contact_name === 'João Victor Santos' && p.starts_at));
});

test('nome completado responde com o texto de pedido atualizado, sem repetir o recibo', async () => {
  const partial = { ...mother, id: 'joao', title: 'Corte - João Victor', contact_name: 'João Victor',
    metadata: { ...mother.metadata, services: ['Corte'], customer_name: 'João Victor', recipient_key: 'joao victor' } };
  const r = await run({ request: contextual, appointments: [partial], texts: ['João Victor Santos'],
    response: 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=João Victor Santos|servicos=Corte|data=2099-09-29|hora=10:00|status=pending_confirmation]' });
  assert.match(r.sentText, /^Pedido atualizado/);
});

test('catálogo completo: se o modelo escreveu a própria lista antes da tag, só a lista oficial sai (regressão Gemini real: lista duplicada)', async () => {
  const r = await run({ request: contextual, texts: ['Quais serviços?'],
    response: 'Claro! Temos:\n• Corte\n• Escova\n• Drenagem\n\n[CATALOGO_COMPLETO]' });
  assert.equal((r.sentText.match(/• Corte/g) || []).length, 1, r.sentText);
  assert.match(r.sentText, /\*Cabelo\*\n• Corte/);
  // Abertura curta de uma linha continua sendo usada.
  const short = await run({ request: contextual, texts: ['Quais serviços?'], response: 'Claro, olha só tudo o que fazemos! [CATALOGO_COMPLETO]' });
  assert.match(short.sentText, /^Claro, olha só tudo o que fazemos!/);
});

test('Gemini sem texto: tenta de novo e, se vier vazio outra vez, envia a mensagem de reserva do salão e passa à equipe (regressão Gemini real)', async () => {
  const fallback = 'Recebi sua mensagem! Já vou pedir para a equipe do salão continuar seu atendimento por aqui.';
  const retried = await run({ request: contextual, extra: { fallback_message: fallback }, texts: ['Tenho 15 anos, posso ir sozinha?'],
    response: ['', 'Menores de idade são atendidos com o pai ou a mãe junto.'] });
  assert.equal(retried.sentText, 'Menores de idade são atendidos com o pai ou a mãe junto.');
  const empty = await run({ request: contextual, extra: { fallback_message: fallback }, texts: ['Tenho 15 anos, posso ir sozinha?'], response: ['', ''] });
  assert.equal(empty.sent, 1, 'a pessoa recebe uma mensagem');
  // Resposta vazia não é resposta cortada: uma nova tentativa só. Se um terceiro texto saísse, seriam três chamadas pagas.
  const third = await run({ request: contextual, extra: { fallback_message: fallback }, texts: ['Tenho 15 anos, posso ir sozinha?'], response: ['', '', 'Terceira chamada.'] });
  assert.equal(third.sentText, fallback);
  assert.equal(empty.sentText, fallback);
  assert.ok(empty.events.some(e => e.handoff === true));
});

test('avaliação presencial: tag com avaliacao=sim registra "Avaliação: serviço" sem a duração do serviço completo', async () => {
  const tag = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Maria Silva|servicos=Corte|data=2099-09-30|hora=10:00|avaliacao=sim|status=pending_confirmation]';
  const r = await run({ request: contextual, response: tag, texts: ['Quero marcar a avaliação, Maria Silva'] });
  assert.equal(r.posted.length, 1);
  assert.equal(r.posted[0].title, 'Avaliação: Corte - Maria Silva');
  assert.equal(r.posted[0].metadata.evaluation_visit, true);
  assert.equal(r.posted[0].metadata.duration_minutes, null);
  assert.equal(r.posted[0].ends_at, null);
  // Sem o campo, segue como serviço normal.
  const normal = await run({ request: contextual, response: tag.replace('|avaliacao=sim', ''), texts: ['Maria Silva'] });
  assert.equal(normal.posted[0].title, 'Corte - Maria Silva');
  assert.equal(normal.posted[0].metadata.evaluation_visit, undefined);
  assert.match(r.prompt, /avaliacao=sim/);
});

test('recibo de avaliação presencial diz que é avaliação (regressão Gemini real: "Mechas loiras para sábado")', async () => {
  const tag = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Maria Silva|servicos=Corte|data=2099-09-30|hora=10:00|avaliacao=sim|status=pending_confirmation]';
  const r = await run({ request: contextual, response: tag, texts: ['Quero marcar a avaliação, Maria Silva'] });
  assert.match(r.sentText, /^Anotei, Maria Silva: Avaliação de Corte,/);
});

test('regras do motor: nome do registro é o da pessoa atendida e duas pessoas na mesma mensagem são registradas uma de cada vez', async () => {
  const r = await run({ request: contextual, texts: ['Oi'], response: 'Oi!' });
  assert.match(r.prompt, /não peça o nome de quem escreve/);
  assert.match(r.prompt, /registre uma pessoa por vez/);
});

test('feriado cadastrado (business_hours.holidays, MM-DD) é tratado como dia fechado: nada é gravado', async () => {
  const tag = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Paulo Mendes|servicos=Corte|data=2099-11-20|hora=10:00|status=pending_confirmation]';
  const hours = { schedule: { segunda: { closed: true }, terca: { start: '09:00', end: '18:00' }, quarta: { start: '09:00', end: '18:00' },
    quinta: { start: '09:00', end: '18:00' }, sexta: { start: '09:00', end: '18:00' }, sabado: { start: '09:00', end: '18:00' }, domingo: { closed: true } } };
  const closed = await run({ request: contextual, extra: { business_hours: { ...hours, holidays: ['11-20'] } }, texts: ['Dia 20 de novembro às 10, Paulo Mendes'],
    response: [tag, 'Nesse dia é feriado e o salão fica fechado. Qual outro dia fica bom?'] });
  assert.deepEqual(closed.posted, []);
  assert.match(closed.sentText, /feriado/);
  const open = await run({ request: contextual, extra: { business_hours: hours }, texts: ['Dia 20 de novembro às 10, Paulo Mendes'], response: tag });
  assert.equal(open.posted.length, 1);
});

test('desistência de pedido que não existe: se a primeira reescrita vier com tag, tenta de novo antes do texto de erro', async () => {
  const reply = 'Não encontrei pedido pendente dela por aqui. Posso ajudar com mais alguma coisa?';
  const r = await run({ request: contextual, appointments: [second], texts: ['Desisto da minha esposa'],
    response: ['Retirei. [ACAO: CANCELAR_PEDIDO|pedido=x|nome=Fernanda Alves Costa]', 'Ok [ACAO: CANCELAR_PEDIDO|pedido=x]', reply] });
  assert.equal(r.sentText, reply);
  assert.deepEqual(r.patched, []);
});

test('recusas do motor viram explicação certa, sem texto fixo genérico (regressão Gemini real com outros nomes)', async () => {
  // Horário que já passou: a IA explica e pede outro, em vez de "me confirma o serviço, o dia e o horário".
  const past = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=José Carlos da Silva|servicos=Corte|data=2000-01-01|hora=14:00|status=pending_confirmation]';
  const pastReply = 'Esse horário já passou. Qual outro dia fica bom para o José Carlos?';
  const r1 = await run({ request: { ...contextual, missing_details_template: 'Para eu registrar seu pedido, me confirma o serviço, o dia e o horário exato que você prefere?' },
    response: [past, pastReply], texts: ['Corte pro meu marido José Carlos da Silva sexta às 14'] });
  assert.equal(r1.sentText, pastReply);
  assert.match(JSON.stringify(r1.calls.filter(c => c.url.includes('generateContent')).at(-1).body), /já passaram/);
  // Nome sem sobrenome da pessoa atendida: pede o sobrenome dela, não "o seu nome".
  const single = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Thaís|servicos=Corte|data=2099-09-30|hora=15:00|status=pending_confirmation]';
  const nameReply = 'Qual é o nome completo da Thaís, com sobrenome?';
  const r2 = await run({ request: { ...contextual, full_name_template: 'Para eu anotar certinho, qual é o seu nome completo?' },
    response: [single, nameReply, YES_NAME], texts: ['Corte pra Thaís dia 30 às 15'] });
  assert.equal(r2.sentText, nameReply);
  assert.match(JSON.stringify(r2.calls.filter(c => c.url.includes('generateContent')).at(-2).body), /pessoa que será atendida/);
});

// Erro de 21/12 (Isabela, Arte Bronze): faltou o sobrenome, a correção operacional pediu o sobrenome e o modelo respondeu "Qual dia e
// horário ficam bons?". A resposta só vale se, pelo significado, pede o sobrenome ou o nome completo; senão vem outra tentativa e,
// por último, o texto do tenant. A conferência é uma chamada curta; se ela falhar, a resposta não é aceita.
const YES_NAME = '{"asks_full_name":true}', NO_NAME = '{"asks_full_name":false}';
const firstNameOnly = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Isabela|servicos=Corte|data=2099-09-30|hora=15:00|status=pending_confirmation]';

test('pedido do nome completo que pergunta outra coisa é recusado e a segunda tentativa pede o sobrenome', async () => {
  const wrong = 'Bom dia, Isabela! Qual dia e horário ficam bons para você?';
  const right = 'Para eu anotar certinho, qual é o seu sobrenome, Isabela?';
  const r = await run({ request: { ...contextual, full_name_template: 'TPL nome completo' },
    response: [firstNameOnly, wrong, NO_NAME, right, YES_NAME], texts: ['Isabela, corte dia 30 às 15'] });
  assert.equal(r.sentText, right);
  assert.ok(!r.events.some(e => e.handoff === true), 'a conversa segue com a IA');
  const checks = r.calls.filter(c => c.url.includes('generateContent') && JSON.stringify(c.body).includes('asks_full_name'));
  assert.equal(checks.length, 2, 'uma conferência por tentativa');
  // Gemini real 21/12: o modelo repetia só a tag nas duas reescritas porque a regra anterior manda devolver somente a tag.
  const rewrites = r.calls.filter(c => c.url.includes('generateContent') && JSON.stringify(c.body).includes('CORREÇÃO OPERACIONAL'));
  assert.ok(rewrites.length >= 1);
  for (const call of rewrites) assert.match(JSON.stringify(call.body), /Ignore qualquer regra anterior que mande devolver somente a tag/);
  assert.ok(!JSON.stringify(checks[0].body).includes('Isabela, corte dia 30'), 'a conferência só recebe o nome e a resposta, não a conversa');
});

test('duas respostas sem pedir o nome: vale o texto de nova tentativa do tenant', async () => {
  const wrong = 'Qual dia e horário ficam bons para você?';
  const r = await run({ request: { ...contextual, full_name_template: 'TPL nome completo' },
    response: [firstNameOnly, wrong, NO_NAME, wrong, NO_NAME], texts: ['Isabela, corte dia 30 às 15'] });
  assert.equal(r.sentText, 'TPL nome completo');
});

test('conferência que falha ou volta inválida não aceita a resposta', async () => {
  const wrong = 'Qual dia e horário ficam bons para você?';
  const r = await run({ request: { ...contextual, full_name_template: 'TPL nome completo' },
    response: [firstNameOnly, wrong, 'não é json', wrong, '{}'], texts: ['Isabela, corte dia 30 às 15'] });
  assert.equal(r.sentText, 'TPL nome completo');
});

test('fora do funcionamento: reescrita com tag ou vazia tenta de novo antes do texto de erro', async () => {
  const hours = { schedule: { segunda: { closed: true }, terca: { start: '09:00', end: '18:00' }, quarta: { start: '09:00', end: '18:00' },
    quinta: { start: '09:00', end: '18:00' }, sexta: { start: '09:00', end: '18:00' }, sabado: { start: '09:00', end: '18:00' }, domingo: { closed: true } }, holidays: ['11-20'] };
  const tag = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Paulo Mendes|servicos=Corte|data=2099-11-20|hora=10:00|status=pending_confirmation]';
  const reply = 'Nesse dia é feriado e o salão fica fechado. Qual outro dia fica bom?';
  const r = await run({ request: contextual, extra: { business_hours: hours }, texts: ['Dia 20 às 10, Paulo Mendes'], response: [tag, tag, reply] });
  assert.equal(r.sentText, reply);
});

test('último recurso por caso: dia fechado e desistência sem pedido usam textos do cadastro, não a mensagem de erro', async () => {
  const hours = { schedule: { segunda: { closed: true }, terca: { start: '09:00', end: '18:00' }, quarta: { start: '09:00', end: '18:00' },
    quinta: { start: '09:00', end: '18:00' }, sexta: { start: '09:00', end: '18:00' }, sabado: { start: '09:00', end: '18:00' }, domingo: { closed: true } }, holidays: ['11-20'] };
  const tag = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Paulo Mendes|servicos=Corte|data=2099-11-20|hora=10:00|status=pending_confirmation]';
  const closedText = 'Nesse dia o salão não abre. Qual outro dia fica bom para você?';
  const closed = await run({ request: { ...contextual, closed_day_template: closedText }, extra: { business_hours: hours },
    texts: ['Dia 20 às 10, Paulo Mendes'], response: [tag, tag, tag] });
  assert.equal(closed.sentText, closedText);
  const noneText = 'Não encontrei pedido pendente dessa pessoa por aqui. Posso ajudar em mais alguma coisa?';
  const cancelTag = 'Retirei. [ACAO: CANCELAR_PEDIDO|pedido=x|nome=Fernanda Alves Costa]';
  const none = await run({ request: { ...contextual, no_pending_request_template: noneText }, appointments: [second],
    texts: ['Desisto da minha esposa'], response: [cancelTag, cancelTag, cancelTag] });
  assert.equal(none.sentText, noneText);
  assert.deepEqual(none.patched, []);
});

test('reescrita que terminou no texto de passar à equipe também não serve: dia fechado usa o texto próprio', async () => {
  const hours = { schedule: { segunda: { closed: true }, terca: { start: '09:00', end: '18:00' }, quarta: { start: '09:00', end: '18:00' },
    quinta: { start: '09:00', end: '18:00' }, sexta: { start: '09:00', end: '18:00' }, sabado: { start: '09:00', end: '18:00' }, domingo: { closed: true } }, holidays: ['11-20'] };
  const tag = 'Certo [ACAO: CRIAR_AGENDAMENTO|nome=Paulo Mendes|servicos=Corte|data=2099-11-20|hora=10:00|status=pending_confirmation]';
  const handoff = 'Vou chamar alguém da equipe para continuar com você por aqui, tá bem?';
  const closedText = 'Nesse dia o salão não abre. Qual outro dia fica bom para você?';
  const r = await run({ request: { ...contextual, closed_day_template: closedText, review_handoff_template: handoff }, extra: { business_hours: hours },
    texts: ['Dia 20 às 10, Paulo Mendes'], response: [tag, handoff + ' [HUMANO_SOLICITADO]', handoff + ' [HUMANO_SOLICITADO]'] });
  assert.equal(r.sentText, closedText);
});

test('regras do motor: primeira vez, profissional e telefone são opcionais e nunca adiam o registro', async () => {
  const r = await run({ request: contextual, texts: ['Oi'], response: 'Oi!' });
  assert.match(r.prompt, /nunca adiam o registro/);
});

// 24/12/2026: o motor contrariava os prompts (tom "O serviço custa X", nome e nascimento juntos no Rharo, reclamação comum
// que o I&C Salon acolhe sem passar). Tom e política são do prompt do salão.
test('regras do motor: tom, perguntas juntas e reclamação seguem as regras do salão', async () => {
  const { prompt } = await run({ request: contextual, texts: ['Oi'], response: 'Oi!' });
  assert.doesNotMatch(prompt, /respostas secas/);
  assert.match(prompt, /Faca somente UMA pergunta por mensagem[^\\]*salvo quando as instruções do salão pedirem dados juntos/);
  assert.doesNotMatch(prompt, /Nunca peca nome \+ dia \+ horario juntos/);
  assert.match(prompt, /Use \[RECLAMACAO\] somente para reclamação real[^\\]*que as instruções do salão mandem passar para a equipe/);
});

// Arte Bronze responde fora do horário cadastrado e desligou o aviso (22/12): o texto fixo já respeitava, o Gemini não.
test('expediente fechado: a instrução do aviso ao encaminhar é o padrão e só o false explícito a tira', async () => {
  const closed = { schedule: Object.fromEntries(['segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado', 'domingo'].map(day => [day, { closed: true }])) };
  const prompt = async extra => (await run({ request: contextual, texts: ['Oi'], response: 'Oi!', extra: { business_hours: closed, ...extra } })).prompt;
  for (const extra of [{}, { handoff_closed_hours_notice: true }, { handoff_closed_hours_notice: null }]) {
    assert.match(await prompt(extra), /Ao encaminhar para humano com expediente fechado, informe que a equipe continuará no próximo expediente\. Nunca sugira que responderá agora/);
  }
  // 25/12/2026: sem o aviso, o estado do expediente também não vai. Com ele, a IA respondeu "a equipe ainda não abriu" a dois emojis.
  assert.match(await prompt({}), /Expediente da equipe: FECHADO/);
  assert.doesNotMatch(await prompt({ handoff_closed_hours_notice: false }),
    /Ao encaminhar para humano com expediente fechado|Nunca sugira que responderá agora|Expediente da equipe|Próxima abertura confirmada/);
});

// 24/12/2026: horário é fato do cadastro. Sem esta linha o prompt do tenant repetia o horário e divergia dele.
test('horário de funcionamento e horários extras chegam ao redator pelo cadastro', async () => {
  const same = { start: '07:00', end: '20:00' };
  const schedule = { segunda: same, terca: same, quarta: same, quinta: same, sexta: same, sabado: same, domingo: { start: '07:00', end: '12:00' } };
  const prompt = async business_hours => (await run({ request: contextual, texts: ['Oi'], response: 'Oi!', extra: business_hours ? { business_hours } : {} })).prompt;
  const open = await prompt({ schedule, holidays: [], extra_hours: { times: ['05:00', '21:00'], surcharge_brl: 10 } });
  assert.match(open, /- Horário de funcionamento: segunda a sábado, 07:00 às 20:00; domingo, 07:00 às 12:00\./);
  // Gemini real (26/12): "o primeiro horário da manhã" virou oferta de 05:00, que tem acréscimo.
  assert.match(open, /- Horários extras de agendamento, fora do funcionamento e com acréscimo: 05:00, 21:00\. Só entram se a pessoa pedir um deles: “primeiro” ou “último horário” é o do funcionamento\./);
  // O registro recusa a hora de fechar; a IA coletava os dados de um pedido para ela.
  assert.match(open, /Pedido para a hora de fechar ou depois dela já está fora do expediente/);
  assert.doesNotMatch(open, /Feriados em que fecha/);
  const closed = await prompt({ schedule: { ...schedule, segunda: { closed: true }, domingo: { closed: true } }, holidays: ['12-25', '01-01'] });
  assert.match(closed, /- Horário de funcionamento: segunda, fechado; terça a sábado, 07:00 às 20:00; domingo, fechado\. Feriados em que fecha: 25\/12, 01\/01\./);
  assert.doesNotMatch(closed, /Horários extras de agendamento/);
  const expired = await prompt({ schedule, extra_hours: { times: ['05:00'], valid_until: '2020-01-01' } });
  assert.doesNotMatch(expired, /Horários extras de agendamento/);
  assert.doesNotMatch(await prompt(null), /Horário de funcionamento:/);
});

// Regras do motor que contrariavam os prompts do ar ou repetiam outra regra do próprio motor (inventário de 24/12/2026).
test('regras do motor: não contrariam o prompt do salão nem se repetem', async () => {
  const { prompt } = await run({ request: contextual, texts: ['Oi'], response: 'Oi!', phoneCandidates: ['5511111111111'],
    extra: { first_contact_greeting: 'Olá! Eu me chamo Thaís.', flyers: [{ id: 'tabela', active: true, title: 'Tabela', trigger_hint: 'preço',
      storage_bucket: 'product-catalog', storage_path: 'salon/flyers/tabela.jpg', mime_type: 'image/jpeg' }] } });
  // Só a montagem do biquíni: dia ou vaga vai para a equipe, sem coletar dados.
  assert.doesNotMatch(prompt, /sem chamar humano apenas para conferir agenda/);
  assert.match(prompt, /quer fazer um serviço, siga as instruções do salão para ele; sem instrução própria, conduza ao próximo dado/);
  // Diferenciais do espaço estão no prompt, não no catálogo.
  assert.match(prompt, /vantagem que não esteja no catálogo nem nas instruções do salão/);
  // O flyer de preço pede o valor numa frase do texto.
  assert.match(prompt, /não repita o que a imagem já mostra, salvo o que a orientação do flyer ou as instruções do salão mandarem escrever/);
  // O prompt manda a saudação inteira; o motor dizia que era só uma base e repetia quando usá-la.
  assert.match(prompt, /SAUDACAO DE PRIMEIRA VEZ \(use quando e como as instruções do salão pedem; cumprimento da hora: (bom dia|boa tarde|boa noite)\)/);
  assert.match(prompt, /fale direto com a pessoa, mesmo que ele a descreva em terceira pessoa/);
  assert.match(prompt, /pelo proximo dado que estiver faltando, na ordem das instruções do salão/);
  assert.match(prompt, /Não cite a duração do serviço se a pessoa não perguntou nem pediu explicação dele/);
  assert.doesNotMatch(prompt, /coé|Se a pessoa informar dados juntos/);
});

// Sinal em 3 etapas e cliente conhecida (Arte Bronze, 09/12/2026): ligados só pela configuração do tenant.
const awaitingDeposit = { ...open, id: 'a-sinal', status: 'pending_payment', metadata: { ...open.metadata, deposit_requested_at: '2099-01-01T00:02:00Z' } };
const depositMode = { ...mode, deposit_after_availability: true, deposit_request_template: 'Vaga disponível. Sinal: R$ 20,00.' };
const geminiCalls = r => r.calls.filter(c => c.url.includes('generateContent')).length;

test('sinal em 3 etapas: imagem com agendamento aguardando sinal vira comprovante, sem Gemini', async () => {
  const r = await run({ request: depositMode, appointments: [awaitingDeposit], texts: ['[image]'], contentTypes: ['image'],
    extra: { payment: { enabled: true, ack_message: 'Recebi seu comprovante! A equipe vai conferir.' } } });
  assert.equal(r.result.ok, true, JSON.stringify(r.result));
  assert.equal(geminiCalls(r), 0);
  assert.equal(r.sentText, 'Recebi seu comprovante! A equipe vai conferir.');
  assert.equal(r.patched[0].status, 'payment_reported');
  const event = r.events.findLast(e => e.ai_provider === 'payment_signal_media' && e.direction === 'outbound');
  assert.equal(event.raw_payload.payment_signal.trigger, 'media_receipt');
  assert.equal(event.handoff, true);
});

test('imagem sem sinal em 3 etapas, ou sem agendamento aguardando sinal, segue para a conversa', async () => {
  for (const [request, appointments] of [[mode, [awaitingDeposit]], [depositMode, []]]) {
    const r = await run({ request, appointments, texts: ['[image]'], contentTypes: ['image'], response: 'Recebi a foto! Como posso ajudar?' });
    assert.equal(r.patched.length, 0);
    assert.equal(geminiCalls(r) > 0, true);
  }
});

test('agendamento aguardando sinal: a IA sabe que falta o sinal e o card vai para "Aguardando sinal"', async () => {
  const r = await run({ request: depositMode, appointments: [awaitingDeposit], texts: ['Tá confirmado?'], response: 'Falta só o comprovante do sinal.' });
  assert.match(r.prompt, /pending_payment\): aguardando o pagamento ou o comprovante do sinal/);
  assert.equal(r.events.at(-1).stage, 'Aguardando sinal');
});

test('cliente conhecida: com saudação de primeira vez configurada, contato marcado pelo telefone abre como cliente já conhecida', async () => {
  const r = await run({ request: mode, texts: ['Oi'], response: 'Oi! Que bom te ver de novo.', extra: { first_contact_greeting: 'Olá! Eu me chamo Thaís.' },
    phoneCandidates: ['5511111111111', '11111111111'], knownContacts: [{ id: 'c1' }] });
  assert.match(r.prompt, /Cliente ja conhecida \(atendimento anterior, agendamento ou contato salvo da empresa\): SIM/);
  assert.match(r.prompt, /a pessoa já é cliente: abra como as instruções do salão pedem para cliente já conhecida/);
  assert.doesNotMatch(r.prompt, /SAUDACAO DE PRIMEIRA VEZ/);
  assert.equal(r.rpc.find(c => c.name === 'magia_exclusion_phone_candidates').body.p_value, CHAT);
  assert.equal(r.rpc.find(c => c.name === 'contacts_known_client').phone, 'in.(5511111111111,11111111111)');
});

test('cliente nova: recebe a saudação de primeira vez como base no estado operacional', async () => {
  const r = await run({ request: mode, texts: ['Oi'], response: 'Olá! Eu me chamo Thaís.', extra: { first_contact_greeting: 'Olá! Eu me chamo Thaís.' },
    phoneCandidates: ['5511111111111'] });
  assert.match(r.prompt, /Cliente ja conhecida[^:]*: NAO/);
  assert.match(r.prompt, /SAUDACAO DE PRIMEIRA VEZ[^\n]*\\nOlá! Eu me chamo Thaís\./);
  assert.match(r.prompt, /a pessoa ainda não é cliente/);
});

test('sem saudação de primeira vez configurada nada muda: sem consulta de cliente conhecida nem linha no prompt', async () => {
  const r = await run({ request: mode, texts: ['Oi'], response: 'Oi!' });
  assert.doesNotMatch(r.prompt, /Cliente ja conhecida|SAUDACAO DE PRIMEIRA VEZ/);
  assert.match(r.prompt, /Esta é a primeira resposta da conversa: abra como as instruções do salão pedem para a primeira resposta/);
  assert.equal(r.rpc.some(c => ['magia_exclusion_phone_candidates', 'contacts_known_client'].includes(c.name)), false);
});

// Flyers sob demanda (settings.flyers): a IA pede com a tag e o motor envia a imagem depois do texto.
const flyers = [
  { id: 'tabela_precos', active: true, title: 'Tabela de preços', trigger_hint: 'quando pedirem preços', storage_bucket: 'product-catalog',
    storage_path: 'salon/flyers/tabela.jpg', mime_type: 'image/jpeg', caption: 'Tabela de dezembro', shows_prices: true },
  { id: 'antigo', active: true, title: 'Antigo', storage_bucket: 'product-catalog', storage_path: 'salon/flyers/antigo.jpg',
    valid_until: '2020-01-01T00:00:00Z' },
  { id: 'outro_tenant', active: true, title: 'Outro', storage_bucket: 'product-catalog', storage_path: 'outro/flyers/x.jpg' },
];
const PRICE_REPLY = 'Te mando a tabela! [ENVIAR_FLYER:tabela_precos]';

// Comparação com as respostas do ar (26/12/2026): em 19 de 124 envios a IA perguntava no texto e a legenda perguntava de novo.
test('flyer com pergunta na legenda: a pergunta final do texto não sai repetida', async () => {
  const asking = [{ ...flyers[0], caption: 'Qual dia e horário ficam bons para você? 🤎' }];
  const send = async (response, list = asking) => (await run({ request: mode, texts: ['Quanto custa?'], response: response + ' [ENVIAR_FLYER:tabela_precos]', extra: { flyers: list } })).sentText;
  const price = 'Boa noite, Aline! A Express custa R$ 65,00 e a 360, R$ 1.300,00.';
  assert.equal(await send(price + '\n\nQual máquina você prefere, e qual dia e horário ficam bons para você?'), price);
  assert.equal(await send('Vou te passar a promoção ❤️ Qual dia fica bom?'), 'Vou te passar a promoção ❤️');
  // Sem pergunta na legenda, ou quando a pergunta é o texto inteiro, nada é cortado.
  assert.equal(await send(price + ' Qual dia fica bom?', flyers), price + ' Qual dia fica bom?');
  assert.equal(await send('A de R$ 1.300,00 serve?'), 'A de R$ 1.300,00 serve?');
});

// Pedido criado pela equipe no painel não tem requested_date: o redator recebia data e hora vazias.
test('pedido pendente sem data no registro da IA chega ao redator com o dia e a hora do agendamento', async () => {
  const manual = { ...mother, metadata: { services: ['Corte'] } };
  const { prompt } = await run({ request: contextual, texts: ['Oi'], response: 'Oi!', appointments: [manual] });
  assert.match(prompt, /pedido_pendente[^}]*2099-09-29[^}]*10:00/);
});

test('flyer pedido pela IA: texto sem a tag e a imagem logo depois, registrada como assistant_flyer', async () => {
  const r = await run({ request: mode, texts: ['Quanto custa?'], response: PRICE_REPLY, extra: { flyers } });
  assert.equal(r.sentText, 'Te mando a tabela!');
  assert.equal(r.media.length, 1);
  assert.equal(r.media[0].media, 'https://db.test/storage/v1/object/public/product-catalog/salon/flyers/tabela.jpg');
  assert.equal(r.media[0].caption, 'Tabela de dezembro');
  assert.equal(r.result.flyer_delivery.sent, true);
  const flyerEvent = r.events.find(e => e.service === 'assistant_flyer');
  assert.equal(flyerEvent.raw_payload.flyer_id, 'tabela_precos');
  assert.equal(flyerEvent.raw_payload.media.origin, 'assistant');
  assert.equal(r.events.find(e => e.raw_payload?.reply_actions)?.raw_payload.reply_actions.flyer_requested, 'tabela_precos');
});

// Erro de 21/12 (Valquíria, Arte Bronze): o flyer herdava handoff=true da resposta de transferência. Sem origem de controle nem
// entrega confirmada, ele virava o "último controle" da conversa e a mensagem seguinte do cliente falhava com
// TURN_CONTROL_ORIGIN_REQUIRED. A transferência é do evento do texto; a imagem que acompanha nunca é controle.
test('flyer enviado numa resposta de transferência não carrega handoff: o controle fica no evento do texto', async () => {
  const r = await run({ request: mode, texts: ['Preciso remarcar'], response: 'Vou passar para a equipe. [HUMANO_SOLICITADO] [ENVIAR_FLYER:tabela_precos]', extra: { flyers } });
  assert.equal(r.media.length, 1, 'a imagem sai');
  const flyerEvent = r.events.find(e => e.service === 'assistant_flyer');
  assert.ok(flyerEvent, 'evento do flyer');
  assert.equal(flyerEvent.handoff, false);
  assert.ok(r.events.some(e => e.service !== 'assistant_flyer' && e.handoff === true), 'o texto continua marcando a transferência');
});

test('o prompt lista só os flyers ativos, válidos e do próprio tenant', async () => {
  const r = await run({ request: mode, texts: ['Oi'], response: 'Oi!', extra: { flyers } });
  assert.match(r.prompt, /FLYERS DISPONIVEIS PARA ENVIO SOB DEMANDA/);
  assert.match(r.prompt, /tabela_precos: quando pedirem preços/);
  assert.doesNotMatch(r.prompt, /antigo:|outro_tenant:/);
  const none = await run({ request: mode, texts: ['Oi'], response: 'Oi!' });
  assert.doesNotMatch(none.prompt, /FLYERS DISPONIVEIS/);
});

test('flyer desconhecido, vencido ou de outro tenant não sai', async () => {
  for (const id of ['antigo', 'outro_tenant', 'nao_existe']) {
    const r = await run({ request: mode, texts: ['Quanto custa?'], response: 'Segue! [ENVIAR_FLYER:' + id + ']', extra: { flyers } });
    assert.equal(r.media.length, 0, id);
    assert.equal(r.result.flyer_delivery.skipped, 'inactive_or_unknown_flyer', id);
    assert.equal(r.sentText, 'Segue!', id);
  }
});

// Revisão de 09/12: o evento do flyer não tem texto e não entrava no histórico do modelo; a IA prometia a imagem de novo
// e a trava de uma vez por sessão a segurava.
test('flyer já enviado nesta conversa (pela IA ou pelo painel) aparece no prompt como já enviado', async () => {
  const sentFlyer = (id, service, minutes) => ({ id: 'ev-' + id, direction: 'outbound', sender_type: 'assistant', message_text: '',
    service, ai_provider: service, raw_payload: { flyer_id: id }, created_at: new Date(Date.UTC(2026, 10, 6, 11, minutes)).toISOString() });
  const extra = { flyers: [...flyers, { id: 'aviso_sem_remarcacao', active: true, title: 'Aviso de data', trigger_hint: 'quando pedirem outra data',
    storage_bucket: 'product-catalog', storage_path: 'salon/flyers/aviso.jpg' },
  { id: 'endereco', active: true, title: 'Endereço', trigger_hint: 'quando perguntarem o endereço', storage_bucket: 'product-catalog',
    storage_path: 'salon/flyers/endereco.jpg' }] };
  const r = await run({ request: mode, texts: ['Me manda a tabela de novo?'], response: 'Está logo acima!', extra,
    // Na ordem do banco (created_at.desc), como a consulta do histórico pede. O vencido ("antigo") não pode sair de novo.
    history: [sentFlyer('antigo', 'assistant_flyer', 3), sentFlyer('aviso_sem_remarcacao', 'operator_flyer', 2),
      sentFlyer('tabela_precos', 'assistant_flyer', 1)] });
  const block = r.prompt.slice(r.prompt.indexOf('FLYERS DISPONIVEIS'));
  const [active, sent] = block.split('Já enviados nesta conversa');
  assert.match(sent, /  - tabela_precos: Tabela/);
  assert.match(sent, /  - aviso_sem_remarcacao: Aviso de data/);
  assert.match(active, /  - endereco: quando perguntarem o endereço/);
  // Gemini real 09/12: com a orientação do flyer ainda na lista de ativos, a segunda pergunta de preço repetia a tabela.
  assert.doesNotMatch(block, /quando pedirem preços|quando pedirem outra data|antigo/);
  const fresh = await run({ request: mode, texts: ['Oi'], response: 'Oi!', extra: { flyers } });
  assert.doesNotMatch(fresh.prompt, /Já enviados nesta conversa/);
});

// Reenvio a pedido da pessoa (09/12). Gemini real: com uma tag própria de reenvio a IA usou a tag normal, a trava segurou
// a imagem e o texto prometeu "segue a localização". Agora é a mesma tag: a IA só a repete quando a pessoa pede de novo
// (o prompt lista os já enviados), e um teto técnico por sessão impede repetição sem fim.
test('pedido de novo: flyer já enviado na sessão sai outra vez, marcado como reenvio', async () => {
  const r = await run({ request: mode, texts: ['Apaguei a tabela, manda de novo?'], extra: { flyers }, flyerSentBefore: true,
    response: 'Claro, aqui está de novo! ' + '[ENVIAR_FLYER:tabela_precos]' });
  assert.equal(r.sentText, 'Claro, aqui está de novo!');
  assert.equal(r.media.length, 1);
  assert.equal(r.result.flyer_delivery.sent, true);
  assert.equal(r.result.flyer_delivery.resend, true);
  assert.equal(r.events.find(e => e.service === 'assistant_flyer').raw_payload.resend, true);
});

test('teto por sessão: com 3 envios do mesmo flyer na sessão não sai mais', async () => {
  const r = await run({ request: mode, texts: ['Manda de novo?'], extra: { flyers }, flyerSentBefore: 3, response: 'Aqui! [ENVIAR_FLYER:tabela_precos]' });
  assert.equal(r.media.length, 0);
  assert.equal(r.result.flyer_delivery.skipped, 'session_limit');
  assert.equal(r.sentText, 'Aqui!');
});

test('o prompt diz quando repetir um flyer só se houver flyer já enviado na conversa', async () => {
  const sent = { id: 'ev-1', direction: 'outbound', sender_type: 'assistant', message_text: '', service: 'assistant_flyer',
    ai_provider: 'assistant_flyer', raw_payload: { flyer_id: 'tabela_precos' }, created_at: '2026-11-06T11:00:00Z' };
  const r = await run({ request: mode, texts: ['Oi'], response: 'Oi!', extra: { flyers }, history: [sent] });
  assert.match(r.prompt, /Não envie de novo por conta própria; só se a pessoa pedir para receber a imagem de novo/);
  const fresh = await run({ request: mode, texts: ['Oi'], response: 'Oi!', extra: { flyers } });
  assert.doesNotMatch(fresh.prompt, /Não envie de novo por conta própria/);
});

// Flyers que vão juntos (settings.flyers[].send_before; pedido da Thaís em 09/12: comparativo e tabela, com a pergunta na
// legenda da última imagem).
const withCompanion = (ids, extra = []) => [{ ...flyers[0], send_before: ids },
  { id: 'comparativo', active: true, title: 'Comparativo', storage_bucket: 'product-catalog', storage_path: 'salon/flyers/comparativo.jpg' },
  ...flyers.slice(1), ...extra];

test('send_before: o flyer acompanhante sai antes do pedido, cada um com o próprio evento', async () => {
  const r = await run({ request: mode, texts: ['Quanto custa?'], response: PRICE_REPLY, extra: { flyers: withCompanion(['comparativo']) } });
  assert.deepEqual(r.media.map(item => item.media.split('/').at(-1)), ['comparativo.jpg', 'tabela.jpg']);
  assert.deepEqual(r.media.map(item => item.caption), ['', 'Tabela de dezembro']);
  assert.deepEqual(r.events.filter(e => e.service === 'assistant_flyer').map(e => e.raw_payload.flyer_id), ['comparativo', 'tabela_precos']);
  assert.equal(r.result.flyer_delivery.flyer_id, 'tabela_precos');
  assert.deepEqual(r.result.flyer_delivery.before.map(item => [item.flyer_id, item.sent]), [['comparativo', true]]);
});

test('send_before: acompanhante já enviado na sessão não se repete; inativo, desconhecido ou o próprio flyer é ignorado', async () => {
  const again = await run({ request: mode, texts: ['Manda a tabela de novo?'], response: PRICE_REPLY, flyerSentBefore: 1,
    extra: { flyers: withCompanion(['comparativo']) } });
  assert.deepEqual(again.media.map(item => item.media.split('/').at(-1)), ['tabela.jpg']);
  assert.equal(again.result.flyer_delivery.before[0].skipped, 'already_sent');
  const ignored = await run({ request: mode, texts: ['Quanto custa?'], response: PRICE_REPLY,
    extra: { flyers: withCompanion(['antigo', 'nao_existe', 'outro_tenant', 'tabela_precos']) } });
  assert.deepEqual(ignored.media.map(item => item.media.split('/').at(-1)), ['tabela.jpg']);
  assert.equal(ignored.result.flyer_delivery.before, undefined);
});

// Conversa da Thaís em 09/12: "Bom dia" dois dias depois da última resposta ficou sem cumprimento, porque qualquer histórico
// proibia a saudação.
test('retomada em outro dia: a primeira resposta do dia pode devolver o cumprimento; no mesmo dia continua sem saudação', async () => {
  const reply = hoursAgo => ({ id: 'ev-1', direction: 'outbound', sender_type: 'assistant', message_text: 'A sessão dura 1h30.', service: 'geral',
    raw_payload: {}, created_at: new Date(Date.now() - hoursAgo * 3600000).toISOString() });
  const otherDay = await run({ request: mode, texts: ['Bom dia', 'Qual o valor?'], response: 'Oi!', history: [reply(26)] });
  assert.match(otherDay.prompt, /- Conversa retomada em outro dia: SIM/);
  assert.match(otherDay.prompt, /Se a mensagem atual trouxer um cumprimento, devolva-o/);
  assert.match(otherDay.prompt, /não se apresente nem repita a abertura de primeiro contato/);
  assert.doesNotMatch(otherDay.prompt, /não abra a resposta com saudação/);
  for (const history of [[reply(0)], [{ ...reply(0), created_at: undefined }], [reply(0), reply(26)]]) {
    const sameDay = await run({ request: mode, texts: ['Qual o valor?'], response: 'Oi!', history });
    assert.match(sameDay.prompt, /não abra a resposta com saudação/);
    assert.doesNotMatch(sameDay.prompt, /retomada em outro dia/);
  }
  const first = await run({ request: mode, texts: ['Bom dia'], response: 'Oi!' });
  assert.doesNotMatch(first.prompt, /retomada em outro dia/);
});

test('falha no envio do flyer não desfaz a resposta já entregue', async () => {
  const r = await run({ request: mode, texts: ['Quanto custa?'], response: PRICE_REPLY, extra: { flyers }, mediaFails: true });
  assert.equal(r.result.ok, true);
  assert.equal(r.sent, 1);
  assert.equal(r.result.flyer_delivery.sent, false);
  assert.match(r.result.flyer_delivery.error, /500/);
});

test('cancelamento sem o nome da pessoa na tag nunca cancela (regressão Gemini real: cancelou a namorada ao desistir da mãe)', async () => {
  for (const tag of ['[ACAO: CANCELAR_PEDIDO|pedido=namorada]', '[ACAO: CANCELAR_PEDIDO]']) {
    const r = await run({ request: contextual, appointments: [second], texts: ['Não quero mais marcar pra minha mãe'],
      response: ['Retirei o pedido da sua mãe. ' + tag, 'Não encontrei pedido pendente da sua mãe. Posso ajudar em algo mais?'] });
    assert.deepEqual(r.patched, [], tag);
  }
});
