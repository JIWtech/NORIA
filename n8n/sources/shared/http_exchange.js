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
