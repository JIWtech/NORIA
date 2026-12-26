'use strict';
// Erro HTTP como o n8n o entrega ao nó de código, para os testes não simularem um erro mais completo que o real. Com
// returnFullResponse e ignoreHttpStatusErrors a resposta vem inteira; sem eles, o helper lança só
// "Request failed with status code N", sem status nem corpo.
class HttpFailure {
  constructor(statusCode, body, headers = {}) { Object.assign(this, { statusCode, body, headers }); }
  deliver(options) {
    if (options.returnFullResponse && options.ignoreHttpStatusErrors) return { statusCode: this.statusCode, headers: this.headers, body: this.body };
    throw new Error('Request failed with status code ' + this.statusCode);
  }
}

// Envolve o httpRequest simulado: a falha com error.response.status, ou devolvida como HttpFailure, chega como no n8n.
function asN8n(handler) {
  return async function n8nHttpRequest(options = {}) {
    let response;
    try { response = await handler(options); } catch (error) {
      if (!error?.response?.status) throw error;
      response = new HttpFailure(error.response.status, error.response.data);
    }
    return response instanceof HttpFailure ? response.deliver(options) : response;
  };
}

module.exports = { HttpFailure, asN8n };
