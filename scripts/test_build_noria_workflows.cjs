const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '..');
const exportsDir = process.env.NORIA_TEST_EXPORTS_DIR || path.join(root, 'n8n/workflows');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-build-test-'));
// Mesmo critério do gerador: hash do conteúdo em LF, estável entre checkouts CRLF (Windows) e LF.
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).digest('hex');
const core = path.join(root, 'n8n/sources/noria_core.js');
const before = sha(core);
try {
  fs.cpSync(exportsDir, path.join(out, 'n8n/workflows'), { recursive: true });
  const run = () => {
    const result = spawnSync(process.execPath, [path.join(root, 'scripts/build_noria_workflows.cjs')], {
      env: { ...process.env, NORIA_BUILD_OUT_DIR: out, NORIA_RETAIL_EXT_WORKFLOW_ID: 'vE8rPAAdzkkVzPBG' }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  };
  run();
  assert.equal(sha(core), before, 'A fonte do CORE foi alterada');
  assert.equal(fs.existsSync(path.join(out, 'n8n/sources/noria_core.js')), false, 'O build gravou a fonte do CORE');
  const manifestPath = path.join(out, 'n8n/build_manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const expected = [
    'n8n/sources/noria_core.js', 'n8n/sources/noria_retail.js', 'n8n/sources/noria_router.js',
    'n8n/sources/noria_turn_dispatch.js', 'n8n/sources/genesis_extension.js', 'n8n/sources/genesis_tenant_identity.js',
    'n8n/sources/whatsapp_normalize_entry.js', 'n8n/sources/nubia_extension.js', 'n8n/sources/noria_extension.js',
    'n8n/sources/joyeria_extension.js', 'n8n/sources/salon/salon_engine.js', 'n8n/sources/salon/tenant_profiles.cjs',
    'n8n/sources/salon/conversation_adapter.cjs', 'n8n/sources/salon/price_guard.cjs',
    'n8n/sources/salon/conversation_route.cjs', 'scripts/lib/retail_region.cjs', 'scripts/lib/shared_regions.cjs', 'scripts/turn_queue_operational_bridge.cjs',
    'n8n/sources/shared/tenant_identity.js', 'n8n/sources/shared/text_utils.js', 'n8n/sources/shared/whatsapp_jid.js',
    'n8n/sources/shared/tenant_contract.js', 'n8n/sources/shared/turn_runtime.js', 'n8n/sources/shared/turn_failure.js',
    'n8n/sources/shared/payment_signal.js', 'n8n/sources/shared/tenant_settings.js', 'n8n/sources/shared/business_hours.js',
    'n8n/sources/shared/emoji_policy.js', 'n8n/sources/shared/http_diagnostics.js',
    'n8n/sources/shared/gemini_rate_limit.js', 'n8n/sources/shared/http_exchange.js', 'n8n/sources/shared/http_client.js',
    'n8n/sources/shared/media_notice.js', 'n8n/sources/shared/supabase_rest.js',
    'n8n/sources/shared/conversation_history.js', 'n8n/sources/shared/appointment_state.js',
    'n8n/sources/shared/appointment_request.js', 'n8n/sources/shared/appointment_template.js', 'n8n/sources/shared/appointment_booking.js',
    'n8n/sources/shared/catalog.js', 'n8n/sources/shared/gemini_usage.js', 'n8n/sources/shared/channel_events.js',
    'n8n/sources/shared/turn_audio.js',
    'n8n/sources/shared/turn_queue.js', 'n8n/sources/shared/flyers.js', 'n8n/sources/shared/loop_guard.js',
    'n8n/sources/shared/quiet_hours.js', 'n8n/sources/shared/gemini_reservation.js', 'n8n/sources/shared/dispatch_http.js', 'n8n/sources/shared/media_ingestion_error.js','n8n/sources/shared/business_contact_name.js',
    'n8n/sources/shared/tenant_credentials.js', 'n8n/sources/shared/message_envelope.js', 'n8n/sources/shared/message_media.js',
    'n8n/sources/genesis_turn_dispatch.js', 'n8n/code/whatsapp_enqueue_core.js', 'n8n/code/whatsapp_select_core.js',
    'n8n/code/whatsapp_prepare_media_ingestion.js', 'n8n/code/whatsapp_finalize_media_ingestion.js',
    'n8n/code/whatsapp_validate_session.js', 'n8n/code/whatsapp_send_product_media.js', 'n8n/code/whatsapp_prepare_sent.js',
    'n8n/code/whatsapp_recover_core.js', 'n8n/code/whatsapp_follow_up_dispatch.js', 'n8n/code/command_router.js',
    'n8n/code/whatsapp_sync_contact.js', 'n8n/code/broadcast_campaign_worker.js', 'n8n/code/whatsapp_capture_manual_reply.js',
    'n8n/code/whatsapp_prepare_context.js', 'n8n/code/whatsapp_avatar_refresh.js', 'n8n/code/whatsapp_appointment_messages_dispatch.js',
  ];
  assert.deepEqual(Object.keys(manifest.source_sha256).sort(), expected.sort());
  for (const file of expected) assert.equal(manifest.source_sha256[file], sha(path.join(root, file)), file);
  const rharoRel = 'n8n/workflows/NORIA-EXT-Rharo-Atendimento-e-Agendamentos--dH6kDxJtiAIKjK0r.json';
  assert.ok(manifest.artifacts.includes(rharoRel), 'manifesto deve incluir o workflow do Rharo');
  const rharoWf = JSON.parse(fs.readFileSync(path.join(out, rharoRel), 'utf8'));
  const salonWf = JSON.parse(fs.readFileSync(path.join(out, 'n8n/workflows/NORIA-EXT-IC-Salon-Atendimento-e-Agendamentos--yxdKP0PeskDMUFSo.json'), 'utf8'));
  assert.equal(rharoWf.id, 'dH6kDxJtiAIKjK0r');
  assert.equal(rharoWf.name, 'NORIA EXT | Rharo | Atendimento e Agendamentos');
  // binaryMode é gravado pelo próprio n8n e pode faltar no molde baixado de produção (Rharo, 16/12/2026); o resto é igual.
  const semBinaryMode = ({ binaryMode, ...settings }) => settings;
  assert.deepEqual(semBinaryMode(rharoWf.settings), semBinaryMode(salonWf.settings));
  assert.deepEqual(rharoWf.connections, salonWf.connections);
  assert.deepEqual(rharoWf.nodes.map(n => n.name), salonWf.nodes.map(n => n.name));
  const routerWf = JSON.parse(fs.readFileSync(path.join(out, 'n8n/workflows/NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json'), 'utf8'));
  const selector = routerWf.nodes.find(n => n.name === 'CORE | Motor conversacional único')?.parameters?.workflowId?.value;
  assert.ok(selector && selector.includes('yxdKP0PeskDMUFSo') && selector.includes('dH6kDxJtiAIKjK0r'));
  const first = fs.readFileSync(manifestPath, 'utf8');
  run();
  assert.equal(fs.readFileSync(manifestPath, 'utf8'), first, 'Build repetido alterou metadados');
  // Mensagens de agendamento: nó próprio no roteador, no gatilho de 1 minuto dos follow-ups, com a fonte testada.
  // O build repetido não duplica o nó nem a ligação.
  const rebuiltRouter = JSON.parse(fs.readFileSync(path.join(out, 'n8n/workflows/NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json'), 'utf8'));
  const appointmentNodes = rebuiltRouter.nodes.filter(n => n.name === 'Processar Mensagens de Agendamento');
  assert.equal(appointmentNodes.length, 1);
  assert.equal(appointmentNodes[0].type, 'n8n-nodes-base.code');
  assert.equal(appointmentNodes[0].parameters.jsCode,
    fs.readFileSync(path.join(root, 'n8n/code/whatsapp_appointment_messages_dispatch.js'), 'utf8').replace(/\r\n/g, '\n').trimEnd());
  assert.deepEqual(rebuiltRouter.connections['Verificar Follow-ups Vencidos'].main.map(branch => branch.map(link => link.node)),
    [['Processar Follow-ups', 'Processar Disparos', 'Processar Mensagens de Agendamento']]);
  assert.ok(manifest.artifacts.includes('n8n/code/whatsapp_appointment_messages_dispatch.js'));
  console.log('Gerador: fontes preservadas, hashes completos e build repetível.');
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}

const profilesModule = require('../n8n/sources/salon/tenant_profiles.cjs');

// Roda o gerador em memória (vm), sem gravar no repositório. extraProfiles entra em TENANT_PROFILES; hidden lista exports
// (caminhos relativos) tratados como ausentes, como num checkout sem a pasta n8n/workflows, que fica fora do git.
function buildInMemory({ extraProfiles = {}, hidden = [] } = {}) {
  const builderPath = path.join(root, 'scripts/build_noria_workflows.cjs');
  const builder = fs.readFileSync(builderPath, 'utf8');
  const builderRequire = createRequire(builderPath);
  const writes = new Map();
  const fileKey = file => path.resolve(String(file));
  const hiddenKeys = new Set(hidden.map(relative => fileKey(path.join(root, relative))));
  const virtualFs = {
    existsSync: file => writes.has(fileKey(file)) || (!hiddenKeys.has(fileKey(file)) && fs.existsSync(file)),
    readFileSync(file, options) {
      if (!writes.has(fileKey(file))) {
        if (hiddenKeys.has(fileKey(file))) throw Object.assign(Error('ENOENT (ausente no teste): ' + file), { code: 'ENOENT' });
        return fs.readFileSync(file, options);
      }
      const bytes = writes.get(fileKey(file));
      const encoding = typeof options === 'string' ? options : options?.encoding;
      return encoding ? bytes.toString(encoding) : Buffer.from(bytes);
    },
    writeFileSync(file, value) { writes.set(fileKey(file), Buffer.from(value)); },
  };
  vm.runInNewContext(builder, {
    __dirname: path.join(root, 'scripts'), __filename: builderPath, Date, process: { env: { NORIA_RETAIL_EXT_WORKFLOW_ID: 'vE8rPAAdzkkVzPBG' } },
    console: { log() {}, warn() {} },
    require: name => name === 'node:fs' ? virtualFs
      : name === '../n8n/sources/salon/tenant_profiles.cjs'
        ? { ...profilesModule, TENANT_PROFILES: Object.freeze({ ...profilesModule.TENANT_PROFILES, ...extraProfiles }) }
        : builderRequire(name),
  }, { filename: builderPath, timeout: 15000 });
  return { virtualFs, read: relative => JSON.parse(virtualFs.readFileSync(path.join(root, relative), 'utf8')) };
}

const nodeIds = workflow => workflow.nodes.map(node => [node.name, node.id]);

// Regressão de 04/12: sem o export local do Rharo, o build criava ids de nó próprios e a publicação barrava
// (NODE_ID_DRIFT), porque o Rharo no ar é cópia do I&C Salon com os mesmos ids. Sem export, a cópia mantém os ids do I&C.
test('sem o export local, o workflow do Rharo sai com os ids de nó do I&C Salon, como no ar', () => {
  const { ic_salon: salon, rharo } = profilesModule.TENANT_PROFILES;
  const { read } = buildInMemory({ hidden: [rharo.workflow_file] });
  const salonWf = read(salon.workflow_file);
  const rharoWf = read(rharo.workflow_file);
  assert.equal(rharoWf.id, rharo.workflow_id);
  assert.equal(rharoWf.name, rharo.workflow_name);
  assert.deepEqual(nodeIds(rharoWf), nodeIds(salonWf));
  assert.deepEqual(rharoWf.connections, salonWf.connections);
  assert.match(rharoWf.nodes.find(n => n.name === 'CORE | Motor conversacional').parameters.jsCode, /"tenant_slug":"rharo"/);
});

// Até 24/12/2026 o "Executar Comando1" era montado por pedaços da fonte dentro do nó baixado do n8n, e outros nós vinham só
// do export: uma correção na fonte podia não chegar ao ar, e um export velho desfazia o que estava no ar.
const ROUTER_FILE = 'n8n/workflows/NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json';
const ROUTER_NODE_SOURCES = {
  'Executar Comando1': 'n8n/code/command_router.js',
  'Normalizar Entrada WhatsApp': 'n8n/sources/whatsapp_normalize_entry.js',
  'Registrar Mensagem na Fila': 'n8n/code/whatsapp_enqueue_core.js',
  'Selecionar Motor WhatsApp': 'n8n/code/whatsapp_select_core.js',
  'Preparar Mídia WhatsApp': 'n8n/code/whatsapp_prepare_media_ingestion.js',
  'Confirmar Mídia WhatsApp': 'n8n/code/whatsapp_finalize_media_ingestion.js',
  'Validar Sessao Antes do Envio': 'n8n/code/whatsapp_validate_session.js',
  'Validar Sessao Apos Fotos': 'n8n/code/whatsapp_validate_session.js',
  'Enviar Fotos do Catalogo': 'n8n/code/whatsapp_send_product_media.js',
  'Preparar Evento Enviado': 'n8n/code/whatsapp_prepare_sent.js',
  'Preparar Contexto JIW': 'n8n/code/whatsapp_prepare_context.js',
  'Capturar Resposta Manual WhatsApp': 'n8n/code/whatsapp_capture_manual_reply.js',
  'Sincronizar Contato WhatsApp': 'n8n/code/whatsapp_sync_contact.js',
  'Ler Fila WhatsApp': 'n8n/code/whatsapp_recover_core.js',
  'Processar Follow-ups': 'n8n/code/whatsapp_follow_up_dispatch.js',
  'Processar Disparos': 'n8n/code/broadcast_campaign_worker.js',
  'Processar Mensagens de Agendamento': 'n8n/code/whatsapp_appointment_messages_dispatch.js',
  'CORE | Preparar dispatch Genesis': 'n8n/sources/genesis_turn_dispatch.js',
  'CORE | Serviços | Preparar dispatch': 'n8n/sources/noria_turn_dispatch.js',
};

test('cada nó de código do Roteador com fonte é a fonte inteira', () => {
  const routerWf = buildInMemory().read(ROUTER_FILE);
  // A única diferença admitida é o carimbo da revisão do motor, que o build grava na fila.
  const unstamped = code => code.trimEnd().replace(/core_revision:\s*'[^']+'/, "core_revision: ''");
  const different = Object.entries(ROUTER_NODE_SOURCES).filter(([name, file]) => {
    const nodes = routerWf.nodes.filter(node => node.name === name);
    assert.equal(nodes.length, 1, name);
    const source = fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n') : '';
    return unstamped(nodes[0].parameters.jsCode) !== unstamped(source);
  }).map(([name]) => name);
  assert.deepEqual(different, []);
});

test('um perfil extra em tenant_profiles gera o workflow e a rota sem nenhuma outra edição no build', () => {
  const extraProfile = Object.freeze({
    tenant_id: 'cccccccc-1111-4222-8333-444444444444',
    tenant_slug: 'extra_teste',
    instance: 'inst_extra',
    label: 'EXTRA TESTE',
    extra_lease_prefix: 'extra_teste_extra:',
    workflow_id: 'WfExtraTeste1234',
    workflow_name: 'NORIA EXT | Extra Teste | Atendimento e Agendamentos',
    workflow_file: 'n8n/workflows/NORIA-EXT-Extra-Teste--WfExtraTeste1234.json',
  });
  const { virtualFs, read } = buildInMemory({ extraProfiles: { extra_teste: extraProfile } });

  const extraWf = read(extraProfile.workflow_file);
  assert.equal(extraWf.id, extraProfile.workflow_id);
  assert.equal(extraWf.name, extraProfile.workflow_name);
  // Workflow novo também é cópia do I&C Salon: mesmos ids de nó, que só precisam ser únicos dentro do workflow.
  assert.deepEqual(nodeIds(extraWf), nodeIds(read(profilesModule.TENANT_PROFILES.ic_salon.workflow_file)));
  const extraCode = extraWf.nodes.find(n => n.name === 'CORE | Motor conversacional')?.parameters?.jsCode || '';
  assert.match(extraCode, /"tenant_slug":"extra_teste"/);
  assert.match(extraCode, /"extra_lease_prefix":"extra_teste_extra:"/);

  const routerWf = JSON.parse(virtualFs.readFileSync(path.join(root, 'n8n/workflows/NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json'), 'utf8'));
  const expr = routerWf.nodes.find(n => n.name === 'CORE | Motor conversacional único')?.parameters?.workflowId?.value || '';
  const choose = new Function('$json', 'return ' + expr.slice(3, -2));
  assert.equal(choose({ tenant_id: extraProfile.tenant_id, tenant_slug: 'extra_teste', instance: 'inst_extra' }), extraProfile.workflow_id);

  const manifest = JSON.parse(virtualFs.readFileSync(path.join(root, 'n8n/build_manifest.json'), 'utf8'));
  assert.ok(manifest.artifacts.includes(extraProfile.workflow_file));
});
