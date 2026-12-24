// Nome do cliente nas variáveis de ambiente do n8n (EVOLUTION_API_KEY_ARTE_BRONZE) e chave do Gemini do cliente
// (GEMINI_API_KEY_<CLIENTE>), senão a geral. Usa o env de cada nó; a chave nunca vem do banco.
function envSuffix(tenantSlug) { return String(tenantSlug || '').toUpperCase().replace(/[^A-Z0-9]/g, '_'); }
function geminiKeyFor(tenantSlug) {
  const suffix = envSuffix(tenantSlug);
  return (suffix && env('GEMINI_API_KEY_' + suffix)) || env('GEMINI_API_KEY');
}
