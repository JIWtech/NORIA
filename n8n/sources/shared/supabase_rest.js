// Módulo dos dois motores (noria_core.js e salon/salon_engine.js), projetado pelo build. Edite aqui e copie para as
// regiões; ver scripts/lib/shared_regions.cjs. Chamadas REST ao Supabase com a chave de serviço; usa env e httpJson.
function supabaseHeaders(prefer) {
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
  return {
    apikey: serviceKey,
    Authorization: 'Bearer ' + serviceKey,
    'Content-Type': 'application/json',
    ...(prefer ? { Prefer: prefer } : {}),
  };
}

function supabaseUrl(pathname) {
  const base = env('SUPABASE_URL').replace(/\/$/, '');
  if (!base) throw new Error('SUPABASE_URL nao configurada no n8n');
  if (!env('SUPABASE_SERVICE_ROLE_KEY')) throw new Error('SUPABASE_SERVICE_ROLE_KEY nao configurada no n8n');
  return base + pathname;
}

async function supabaseGet(pathname) {
  return httpJson('GET', supabaseUrl(pathname), supabaseHeaders());
}

async function supabasePost(pathname, payload, prefer = 'return=representation') {
  return httpJson('POST', supabaseUrl(pathname), supabaseHeaders(prefer), payload);
}

async function supabasePatch(pathname, payload, prefer = 'return=representation') {
  return httpJson('PATCH', supabaseUrl(pathname), supabaseHeaders(prefer), payload);
}

function encodeFilter(value) {
  return encodeURIComponent(String(value));
}

// Text of a failed Supabase REST call, including the PostgREST body when the HTTP
// client exposes it. Used only to recognise database contract errors by token.
function supabaseErrorText(error) {
  return [error?.message, error?.description, error?.response?.data, error?.response?.body,
    error?.cause?.response?.data, error?.cause?.response?.body, error?.context?.data]
    .map(part => {
      if (typeof part === 'string') return part;
      try { return part === undefined || part === null ? '' : JSON.stringify(part); } catch (_) { return ''; }
    }).join(' ');
}
