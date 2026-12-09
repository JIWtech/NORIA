'use strict';
// Regiões compartilhadas: o código de n8n/sources/shared/<nome>.js é projetado pelo build entre `// >>> shared_<nome>` e
// `// <<< shared_<nome>` nas fontes que o usam. A cópia dentro de cada fonte mantém a fonte autocontida (leitura e testes
// que carregam a fonte crua) e precisa ser igual ao módulo; scripts/test_shared_regions.cjs confere. Para mudar esse
// código, edite o módulo em n8n/sources/shared/ e copie o mesmo texto para as regiões: o build reescreve a região a partir
// do módulo, então uma correção feita só dentro de um motor não chega ao n8n.

// Módulos projetados nos dois motores conversacionais: n8n/sources/noria_core.js e n8n/sources/salon/salon_engine.js.
// Nenhum nome pode ser prefixo de outro, porque o marcador é localizado por texto.
const ENGINE_SHARED_MODULES = ['text_utils', 'tenant_contract', 'turn_runtime', 'turn_failure', 'payment_signal', 'tenant_settings',
  'business_hours', 'emoji_policy', 'http_diagnostics', 'gemini_rate_limit', 'http_client',
  'media_notice', 'supabase_rest', 'conversation_history', 'appointment_state',
  'appointment_request', 'appointment_booking', 'catalog', 'gemini_usage',
  'channel_events', 'session_recall', 'turn_audio', 'turn_queue'];
// Módulos do motor de salão e do roteador de comandos (n8n/code/command_router.js), fora do motor CORE.
const SALON_ROUTER_SHARED_MODULES = ['flyers'];

function projectSharedRegion(code, name, source) {
  const start = '// >>> shared_' + name, end = '// <<< shared_' + name;
  if (code.split(start).length !== 2 || code.split(end).length !== 2) throw new Error('SHARED_REGION_MARKERS_INVALID: ' + name);
  const from = code.indexOf(start), to = code.indexOf(end, from);
  if (to < from) throw new Error('SHARED_REGION_MARKERS_INVALID: ' + name);
  return code.slice(0, from) + start + '\n' + source.trimEnd() + '\n' + end + code.slice(to + end.length);
}

module.exports = { ENGINE_SHARED_MODULES, SALON_ROUTER_SHARED_MODULES, projectSharedRegion };
