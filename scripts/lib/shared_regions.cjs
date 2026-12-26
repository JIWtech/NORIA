'use strict';
// Regiões compartilhadas: o código de n8n/sources/shared/<nome>.js é projetado pelo build entre `// >>> shared_<nome>` e
// `// <<< shared_<nome>` nas fontes que o usam. A cópia dentro de cada fonte mantém a fonte autocontida (leitura e testes
// que carregam a fonte crua) e precisa ser igual ao módulo; scripts/test_shared_regions.cjs confere. Para mudar esse
// código, edite o módulo em n8n/sources/shared/ e copie o mesmo texto para as regiões: o build reescreve a região a partir
// do módulo, então uma correção feita só dentro de um motor não chega ao n8n.

// Módulos projetados nos dois motores conversacionais: n8n/sources/noria_core.js e n8n/sources/salon/salon_engine.js.
// Nenhum nome pode ser prefixo de outro, porque o marcador é localizado por texto.
const ENGINE_SHARED_MODULES = ['text_utils', 'tenant_contract', 'turn_runtime', 'turn_failure', 'payment_signal', 'tenant_settings',
  'business_hours', 'emoji_policy', 'http_diagnostics', 'gemini_rate_limit', 'http_exchange', 'tenant_credentials', 'http_client',
  'media_notice', 'supabase_rest', 'conversation_history', 'loop_guard', 'appointment_state',
  'appointment_booking', 'catalog', 'gemini_usage',
  'channel_events', 'turn_audio', 'turn_queue'];
// Módulos do motor de salão e do roteador de comandos (n8n/code/command_router.js), fora do motor CORE.
const SALON_ROUTER_SHARED_MODULES = ['appointment_template', 'flyers'];
// Módulos dos nós de código do roteador, fora dos motores, e as fontes que os usam.
const ROUTER_NODE_SHARED_MODULES = {
  // http_exchange e tenant_credentials também estão em ENGINE_SHARED_MODULES: são comuns aos motores e aos nós.
  http_exchange: ['n8n/code/broadcast_campaign_worker.js', 'n8n/code/command_router.js',
    'n8n/code/whatsapp_appointment_messages_dispatch.js', 'n8n/code/whatsapp_avatar_refresh.js', 'n8n/code/whatsapp_follow_up_dispatch.js',
    'n8n/code/whatsapp_prepare_media_ingestion.js', 'n8n/code/whatsapp_select_core.js',
    'n8n/sources/noria_turn_dispatch.js', 'n8n/sources/whatsapp_normalize_entry.js'],
  quiet_hours: ['n8n/code/broadcast_campaign_worker.js', 'n8n/code/whatsapp_follow_up_dispatch.js'],
  gemini_reservation: ['n8n/code/broadcast_campaign_worker.js', 'n8n/code/command_router.js',
    'n8n/code/whatsapp_appointment_messages_dispatch.js', 'n8n/code/whatsapp_follow_up_dispatch.js'],
  tenant_credentials: ['n8n/code/broadcast_campaign_worker.js', 'n8n/code/command_router.js',
    'n8n/code/whatsapp_appointment_messages_dispatch.js', 'n8n/code/whatsapp_avatar_refresh.js', 'n8n/code/whatsapp_follow_up_dispatch.js',
    'n8n/code/whatsapp_prepare_media_ingestion.js', 'n8n/code/whatsapp_send_product_media.js'],
  dispatch_http: ['n8n/code/whatsapp_appointment_messages_dispatch.js', 'n8n/code/whatsapp_follow_up_dispatch.js'],
  media_ingestion_error: ['n8n/code/whatsapp_finalize_media_ingestion.js', 'n8n/code/whatsapp_prepare_media_ingestion.js'],
  message_envelope: ['n8n/code/whatsapp_capture_manual_reply.js', 'n8n/code/whatsapp_enqueue_core.js',
    'n8n/code/whatsapp_prepare_media_ingestion.js', 'n8n/sources/whatsapp_normalize_entry.js'],
  message_media: ['n8n/code/whatsapp_capture_manual_reply.js', 'n8n/code/whatsapp_enqueue_core.js',
    'n8n/code/whatsapp_prepare_media_ingestion.js'],
  business_contact_name: ['n8n/code/whatsapp_capture_manual_reply.js', 'n8n/code/whatsapp_sync_contact.js',
    'n8n/sources/whatsapp_normalize_entry.js'],
};

function projectSharedRegion(code, name, source) {
  const start = '// >>> shared_' + name, end = '// <<< shared_' + name;
  if (code.split(start).length !== 2 || code.split(end).length !== 2) throw new Error('SHARED_REGION_MARKERS_INVALID: ' + name);
  const from = code.indexOf(start), to = code.indexOf(end, from);
  if (to < from) throw new Error('SHARED_REGION_MARKERS_INVALID: ' + name);
  return code.slice(0, from) + start + '\n' + source.trimEnd() + '\n' + end + code.slice(to + end.length);
}

// Projeta cada região marcada no código a partir do módulo de mesmo nome.
function projectMarkedRegions(code, readModule) {
  return [...code.matchAll(/^\/\/ >>> shared_(\w+)$/gm)].reduce((current, [, name]) => projectSharedRegion(current, name, readModule(name)), code);
}

module.exports = { ENGINE_SHARED_MODULES, SALON_ROUTER_SHARED_MODULES, ROUTER_NODE_SHARED_MODULES, projectSharedRegion, projectMarkedRegions };
