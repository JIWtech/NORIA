'use strict';
// Helper único para coletar e ocultar segredos em logs, relatórios e mensagens de erro.

const REGEX_CHAVE_SEGREDO = /(?:key|token|secret|password|authorization)/i;
const REGEX_SEGREDO_INLINE = /\b([A-Za-z0-9_-]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Za-z0-9_-]*"?\s*[:=]\s*)(["']?)(\[OCULTO\]|[^\s,'";)}\]]+)\2/gi;
const REGEX_BEARER = /\b(Bearer)\s+(\[OCULTO\]|[^\s,'";)}\]]+)/gi;
const REGEX_URL_CRED = /(https?:\/\/[^:\s/@]+:)(\[OCULTO\]|[^@\s/]+)(@)/gi;
const REGEX_VALOR_BEARER = /^Bearer\s+(.+)$/i;

function escaparRegex(texto) {
  return texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function adicionarSegredo(valor, destino) {
  if (typeof valor !== 'string') return;
  const limpo = valor.trim();
  if (!limpo) return;
  destino.add(limpo);

  const bearer = REGEX_VALOR_BEARER.exec(limpo);
  if (bearer && bearer[1].trim()) {
    destino.add(bearer[1].trim());
  }
}

function coletarRecursivo(valor, destino, visitados, emChaveSensivel) {
  if (valor === null || valor === undefined) return destino;
  if (typeof valor === 'string') {
    if (emChaveSensivel) adicionarSegredo(valor, destino);
    return destino;
  }
  if (typeof valor !== 'object') return destino;
  if (visitados.has(valor)) return destino;
  visitados.add(valor);

  if (Array.isArray(valor)) {
    for (const item of valor) {
      coletarRecursivo(item, destino, visitados, emChaveSensivel);
    }
    return destino;
  }

  for (const [chave, item] of Object.entries(valor)) {
    const sensivel = emChaveSensivel || REGEX_CHAVE_SEGREDO.test(chave);
    if (typeof item === 'string') {
      if (sensivel) adicionarSegredo(item, destino);
    } else if (item && typeof item === 'object') {
      coletarRecursivo(item, destino, visitados, sensivel);
    }
  }
  return destino;
}

// Percorre um objeto e coleta valores associados a chaves sensíveis.
function coletarSegredos(obj) {
  return coletarRecursivo(obj, new Set(), new WeakSet(), false);
}

function normalizarSegredos(segredos) {
  if (!segredos || typeof segredos === 'string' || typeof segredos[Symbol.iterator] !== 'function') {
    return [];
  }
  const unicos = new Set();
  for (const item of segredos) {
    if (typeof item === 'string') {
      const limpo = item.trim();
      if (limpo) unicos.add(limpo);
    }
  }
  return Array.from(unicos).sort((a, b) => b.length - a.length);
}

// Substitui segredos conhecidos e padrões inline sensíveis por [OCULTO].
function ocultarSegredos(texto, segredos = []) {
  if (texto === null || texto === undefined) return '';
  let saida = String(texto);

  for (const segredo of normalizarSegredos(segredos)) {
    if (segredo.length >= 4) {
      saida = saida.split(segredo).join('[OCULTO]');
    } else {
      const padrao = new RegExp(`(?<![A-Za-z0-9_])${escaparRegex(segredo)}(?![A-Za-z0-9_])`, 'g');
      saida = saida.replace(padrao, '[OCULTO]');
    }
  }

  saida = saida.replace(REGEX_SEGREDO_INLINE, (match, prefixo, aspa, valor) => (
    valor === '[OCULTO]' ? match : `${prefixo}${aspa}[OCULTO]${aspa}`
  ));
  saida = saida.replace(REGEX_BEARER, (match, prefixo, valor) => (
    valor === '[OCULTO]' ? match : `${prefixo} [OCULTO]`
  ));
  saida = saida.replace(REGEX_URL_CRED, (match, prefixo, valor, sufixo) => (
    valor === '[OCULTO]' ? match : `${prefixo}[OCULTO]${sufixo}`
  ));
  return saida;
}

module.exports = {
  ocultarSegredos,
  coletarSegredos,
};
