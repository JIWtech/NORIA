'use strict';
// Ficha do tenant que o vigia grava no pacote do caso: onde ler sobre o tenant, sem copiar conteúdo.

const fs = require('node:fs');
const path = require('node:path');

const SLUG_VALIDO = /^[a-z0-9_]{2,60}$/;
const EXTENSOES_DOC = new Set(['.md', '.txt']);
// Saídas do simulador e histórico arquivado não descrevem o tenant hoje: ficam fora da ficha.
const PASTAS_IGNORADAS = new Set(['simulador', 'archive']);

// O mapa do simulador é a fonte única de "qual EXT" e "qual pasta" por tenant.
function carregarMapaSimulador(raiz) {
  const arquivo = path.join(raiz, 'scripts/simulador/tenants.cjs');
  if (!fs.existsSync(arquivo)) return {};
  delete require.cache[require.resolve(arquivo)];
  return require(arquivo);
}

// Caminhos relativos à raiz, com "/" e em ordem estável.
function listarDocumentos(raiz, pastaRelativa) {
  const inicio = path.join(raiz, pastaRelativa);
  if (!fs.existsSync(inicio)) return [];
  const encontrados = [];
  const visitar = (dir) => {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const completo = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        if (!PASTAS_IGNORADAS.has(entrada.name)) visitar(completo);
      }
      else if (EXTENSOES_DOC.has(path.extname(entrada.name).toLowerCase())) {
        encontrados.push(path.relative(raiz, completo).split(path.sep).join('/'));
      }
    }
  };
  visitar(inicio);
  return encontrados.sort();
}

function montarFicha({ raiz, slug, marcas = {} }) {
  if (typeof slug !== 'string' || !SLUG_VALIDO.test(slug)) throw new Error('slug inválido para a ficha do tenant');
  raiz = path.resolve(raiz);
  const entrada = carregarMapaSimulador(raiz)[slug];
  const pasta = `clients/${entrada?.pasta || slug}`;
  return {
    slug,
    pasta,
    ext: entrada?.ext ?? null,
    simulavel: Boolean(entrada),
    documentos: listarDocumentos(raiz, pasta),
    marcas: { ...marcas },
  };
}

module.exports = { montarFicha };
