// Despachante das mensagens automáticas de agendamento (nó "Processar Mensagens de Agendamento" do roteador).
// Contrato: reserva pela RPC, monta o texto do modelo do tenant (sem Gemini), confere de novo logo antes de enviar,
// envia pela instância Evolution do próprio tenant, grava o evento sem mover o card e encerra a reserva.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const code = fs.readFileSync(path.join(__dirname, '../n8n/code/whatsapp_appointment_messages_dispatch.js'), 'utf8');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

const TEMPLATE = 'Oi, {nome}! Como ficou seu bronze de {servicos} ({data}, às {hora})? Use hidratante gelado e evite banho quente por 2 dias.';
function job(overrides = {}) {
  return { job_id: 'job-1', lease_token: 'lease-1', kind: 'aftercare', tenant_id: 'tenant-a', tenant_slug: 'arte_bronze',
    appointment_id: 'appt-1', slot_at: '2026-12-06T17:00:00Z', external_conversation_id: '5521988887777@s.whatsapp.net',
    contact_name: 'Maria Souza', title: 'Máquina 360', starts_at: '2026-12-06T17:00:00Z', ends_at: '2026-12-06T18:00:00Z',
    services: ['Máquina 360', 'Clareamento dos pelos'], timezone: 'America/Sao_Paulo', template: TEMPLATE, ...overrides };
}
const ENV = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'fake', EVOLUTION_API_URL_ARTE_BRONZE: 'https://evo.test',
  EVOLUTION_API_KEY_ARTE_BRONZE: 'fake', EVOLUTION_INSTANCE_ARTE_BRONZE: 'testes_arte_bronze' };

async function run({ jobs = [job()], check = { ok: true }, env = ENV, sendError = null, eventError = null, lastStage = 'Agendamento confirmado',
  channels = [{ external_id: 'testes_arte_bronze', config: {} }] } = {}) {
  const calls = [], finishes = [], releases = [], sends = [], events = [], checks = [];
  const request = async ({ url, method, body, headers }) => {
    const u = new URL(url), name = u.pathname.split('/').at(-1);
    calls.push({ name, method, search: decodeURIComponent(u.search), body, headers });
    if (name === 'magia_claim_appointment_messages') return jobs;
    if (name === 'magia_check_appointment_message') { checks.push(body); return check; }
    if (name === 'magia_finish_appointment_message') { finishes.push(body); return true; }
    if (name === 'magia_release_appointment_message') { releases.push(body); return true; }
    if (name === 'channels') return channels;
    if (name === 'channel_events' && method === 'GET') return lastStage === null ? [] : [{ stage: lastStage }];
    if (name === 'channel_events' && method === 'POST') {
      if (eventError) throw new Error(eventError);
      events.push(body); return [{ id: 'event-1' }];
    }
    if (u.hostname === 'evo.test') {
      if (sendError) throw new Error(sendError);
      sends.push({ url, body, headers }); return { key: { id: 'wamid-1' } };
    }
    throw new Error('Unexpected ' + method + ' ' + url);
  };
  const result = await new AsyncFunction('$env', code).call({ helpers: { httpRequest: request } }, env);
  return { result: result.map(item => item.json), calls, finishes, releases, sends, events, checks };
}

test('sem nada no prazo, a rodada faz só a reserva (custo com o recurso desligado)', async () => {
  const r = await run({ jobs: [] });
  assert.deepEqual(r.calls.map(call => call.name), ['magia_claim_appointment_messages']);
  assert.deepEqual(r.result, []);
});

test('pós-atendimento: monta o texto do modelo do tenant, confere, envia pela instância do tenant e registra o evento', async () => {
  const r = await run();
  assert.equal(r.sends.length, 1);
  assert.equal(r.sends[0].url, 'https://evo.test/message/sendText/testes_arte_bronze');
  assert.deepEqual(r.sends[0].body, { number: '5521988887777',
    text: 'Oi, Maria! Como ficou seu bronze de Máquina 360 e Clareamento dos pelos (domingo, 6 de dezembro, às 14:00)? Use hidratante gelado e evite banho quente por 2 dias.' });
  assert.deepEqual(r.checks, [{ p_job: 'job-1', p_lease: 'lease-1' }]);
  const checkAt = r.calls.findIndex(call => call.name === 'magia_check_appointment_message');
  const sendAt = r.calls.findIndex(call => call.name === 'testes_arte_bronze');
  assert.ok(checkAt >= 0 && checkAt === sendAt - 1, 'confere logo antes de enviar');
  assert.equal(r.events.length, 1);
  assert.deepEqual({ ...r.events[0], message_text: undefined }, {
    tenant_id: 'tenant-a', tenant_slug: 'arte_bronze', channel_type: 'whatsapp', external_conversation_id: '5521988887777@s.whatsapp.net',
    external_message_id: 'wamid-1', direction: 'outbound', sender_type: 'assistant', contact_name: 'Maria Souza', message_text: undefined,
    service: 'appointment_aftercare', stage: 'Agendamento confirmado', handoff: false, ai_provider: 'configured_message', ai_model: null,
    delivery_status: 'sent', raw_payload: { appointment_message: { job_id: 'job-1', kind: 'aftercare', appointment_id: 'appt-1', slot_at: '2026-12-06T17:00:00Z' } },
  });
  assert.equal(r.events[0].message_text, r.sends[0].body.text);
  assert.deepEqual(r.finishes, [{ p_job: 'job-1', p_lease: 'lease-1', p_status: 'sent', p_event: 'event-1', p_error: '' }]);
  assert.deepEqual(r.result, [{ id: 'job-1', kind: 'aftercare', status: 'sent' }]);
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

test('sem nome da cliente, o cumprimento fica sem o nome', async () => {
  const r = await run({ jobs: [job({ contact_name: '', template: 'Oi, {nome}! Cuidados com o bronze.' })] });
  assert.equal(r.sends[0].body.text, 'Oi! Cuidados com o bronze.');
  const titleOnly = await run({ jobs: [job({ services: [], template: 'Cuidados depois de {servicos}.' })] });
  assert.equal(titleOnly.sends[0].body.text, 'Cuidados depois de Máquina 360.');
});

test('modelo inválido não sai: vazio, longo, marcador desconhecido ou valor em reais', async () => {
  const cases = [['', 'template_invalid:empty'], ['x'.repeat(901), 'template_invalid:too_long'],
    ['Oi, {nome}! Sinal de {valor_sinal}.', 'template_invalid:placeholder'], ['Manutenção por R$ 90,00.', 'template_invalid:currency'],
    ['Manutenção por 90 reais.', 'template_invalid:currency']];
  for (const [template, error] of cases) {
    const r = await run({ jobs: [job({ template })] });
    assert.equal(r.sends.length, 0, template);
    assert.equal(r.checks.length, 0, template);
    assert.deepEqual(r.finishes.map(item => [item.p_status, item.p_error]), [['failed', error]], template);
  }
});

test('a conferência recusa: encerra como cancelado com o motivo, sem enviar', async () => {
  for (const reason of ['not_eligible', 'rescheduled', 'disabled', 'opted_out', 'lease_lost']) {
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

test('isolamento: sem credenciais do tenant ou sem o canal da instância dele, falha sem enviar', async () => {
  const noCreds = await run({ env: { ...ENV, EVOLUTION_API_KEY_ARTE_BRONZE: '' } });
  assert.equal(noCreds.sends.length, 0);
  assert.equal(noCreds.finishes[0].p_status, 'failed');
  const otherChannel = await run({ channels: [{ external_id: 'outra_instancia', config: {} }] });
  assert.equal(otherChannel.sends.length, 0);
  assert.equal(otherChannel.finishes[0].p_status, 'failed');
  const read = otherChannel.calls.find(call => call.name === 'channels');
  assert.match(read.search, /tenant_id=eq\.tenant-a/);
});

test('falha no envio ou na gravação depois do envio vira incerto e nunca reenvia', async () => {
  const sendFail = await run({ sendError: 'socket hang up' });
  assert.equal(sendFail.finishes[0].p_status, 'uncertain');
  const eventFail = await run({ eventError: 'insert failed' });
  assert.equal(eventFail.sends.length, 1);
  assert.equal(eventFail.finishes[0].p_status, 'uncertain');
  assert.match(eventFail.finishes[0].p_error, /^sent_event_not_recorded:wamid-1:/);
});

test('lembrete: mesmo caminho, com o serviço do lembrete no evento; tipo desconhecido não sai', async () => {
  const r = await run({ jobs: [job({ kind: 'reminder', template: 'Lembrete do seu horário: {servicos}, {data}, às {hora}.' })] });
  assert.equal(r.sends[0].body.text, 'Lembrete do seu horário: Máquina 360 e Clareamento dos pelos, domingo, 6 de dezembro, às 14:00.');
  assert.equal(r.events[0].service, 'appointment_reminder');
  assert.deepEqual(r.events[0].raw_payload.appointment_message.kind, 'reminder');
  assert.deepEqual(r.result, [{ id: 'job-1', kind: 'reminder', status: 'sent' }]);
  const unknown = await run({ jobs: [job({ kind: 'birthday' })] });
  assert.equal(unknown.sends.length, 0);
  assert.equal(unknown.finishes[0].p_status, 'failed');
});

test('uma falha não derruba a rodada: os demais itens seguem', async () => {
  const r = await run({ jobs: [job({ job_id: 'bad', template: '' }), job({ job_id: 'good', lease_token: 'lease-2' })] });
  assert.deepEqual(r.result.map(item => [item.id, item.status]), [['bad', 'failed'], ['good', 'sent']]);
});
