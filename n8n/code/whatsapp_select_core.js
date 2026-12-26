const input = $json;
const base = String($env.SUPABASE_URL || '').replace(/\/$/, '');
const key = $env.SUPABASE_SERVICE_ROLE_KEY;
if (!base || !key) throw new Error('Supabase environment unavailable');
const headers = { apikey: key, Authorization: 'Bearer ' + key };
// >>> shared_http_exchange
// Chamada HTTP dos motores, do Roteador e dos disparadores. O erro do helper do n8n chega ao nó de código sem status nem
// corpo; por isso a resposta é pedida inteira e o erro é montado aqui, com o que o serviço respondeu. Projetado pelo build;
// edite aqui e copie para as regiões (ver scripts/lib/shared_regions.cjs).
async function httpExchange(httpHelpers, options) {
  const response = await httpHelpers.httpRequest({ ...options, returnFullResponse: true, ignoreHttpStatusErrors: true });
  const complete = response && typeof response === 'object' && Number.isInteger(response.statusCode) && 'body' in response;
  if (!complete) return response;
  if (response.statusCode < 400) return response.body;
  const error = new Error('Request failed with status code ' + response.statusCode);
  error.statusCode = response.statusCode;
  error.response = { status: response.statusCode, headers: response.headers || {}, data: response.body };
  error.message = supabaseRaisedToken(error) || error.message;
  throw error;
}

// The exception token a database function raised (PostgREST answers RAISE EXCEPTION with HTTP 400), so a failed
// call is recorded by its contract error instead of the HTTP client's generic message. Only our own uppercase tokens.
function supabaseRaisedToken(error) {
  const candidates = [error?.response?.data, error?.response?.body, error?.error,
    error?.cause?.response?.data, error?.cause?.response?.body, error?.context?.data];
  for (let data of candidates) {
    if (typeof data === 'string' && data.length <= 16384) {
      try { data = JSON.parse(data); } catch { continue; }
    }
    const message = data && typeof data === 'object' ? data.message : null;
    if (typeof message === 'string' && /^[A-Z][A-Z0-9_:]{5,80}$/.test(message)) return message;
  }
  return '';
}
// <<< shared_http_exchange
// Read-only GETs get one retry, only for a transient failure (timeout, network, 429, 5xx). A burst of
// media arrives as concurrent webhooks; a 4xx or a second failure still fails closed.
const transient = error => {
  const status = Number(error?.statusCode || 0);
  return status === 429 || status >= 500 || (!status && /timeout|ECONNABORTED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|socket hang up/i.test(String(error?.code || error?.message || '')));
};
const read = async url => {
  const request = () => httpExchange(this.helpers, { method: 'GET', url, headers, json: true, timeout: 5000 });
  try { return await request(); }
  catch (error) {
    if (!transient(error)) throw error;
    return request();
  }
};
// One request with only the routing fields: the full settings carries prompts and snapshots (over 100 KB).
const fields = 'mode:settings->>whatsapp_processing_mode,capability:settings->>conversation_capability,'
  + 'exclusion:settings->contact_exclusion_enabled,quiet:settings->debounce_window_ms,fragment:settings->fragment_debounce_window_ms';
const tenants = await read(base + '/rest/v1/tenants?select=' + encodeURIComponent('id,status,tenant_settings(' + fields + ')')
  + '&slug=eq.' + encodeURIComponent(input.tenant_slug) + '&limit=1');
const tenant = tenants[0];
if (!tenant) return { json: { ...input, use_conversation_core: false } };
const settings = (Array.isArray(tenant.tenant_settings) ? tenant.tenant_settings[0] : tenant.tenant_settings) || {};
const useCore = settings.mode === 'conversation_core_v1';
if ((settings.exclusion === true || settings.exclusion === 'true') && !useCore) {
  throw new Error('Contact exclusions require the guarded conversation core; legacy fallback blocked');
}
if (useCore && tenant.status !== 'active') throw new Error('Core requires active tenant');
return { json: { ...input, tenant_id: tenant.id, use_conversation_core: useCore,
  core_sales: settings.capability === 'sales_v1',
  core_quiet_ms: Math.max(3000, Math.min(Number(settings.quiet) || 8000, 12000)),
  core_fragment_ms: Math.max(3000, Math.min(Number(settings.fragment) || 12000, 45000)),
} };
