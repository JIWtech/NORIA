'use strict';
// Leitura, gravação e listagem das marcas git no-ar/<workflowId>.

const PREFIXO_MARCA = 'no-ar/';
const REGEX_WORKFLOW_ID = /^[A-Za-z0-9._-]+$/;
const REGEX_COMMIT = /^[A-Za-z0-9][A-Za-z0-9._~^-]*$/;

function validarGit(git) {
  if (typeof git !== 'function') {
    throw new Error('executor git inválido para operar marcas');
  }
}

function nomeTagMarca(workflowId) {
  if (typeof workflowId !== 'string') {
    throw new Error('workflowId inválido para marca no-ar');
  }
  const limpo = workflowId.trim();
  if (!limpo || limpo.includes('..') || !REGEX_WORKFLOW_ID.test(limpo)) {
    throw new Error(`workflowId inválido para marca no-ar: ${limpo || '(vazio)'}`);
  }
  return `${PREFIXO_MARCA}${limpo}`;
}

function validarCommit(commit) {
  if (typeof commit !== 'string') {
    throw new Error('commit inválido para gravar marca');
  }
  const limpo = commit.trim();
  if (!limpo || !REGEX_COMMIT.test(limpo)) {
    throw new Error('commit inválido para gravar marca');
  }
  return limpo;
}

// Lê o hash do commit apontado pela tag no-ar/<workflowId>, ou null se não existir.
function lerMarca(git, workflowId) {
  validarGit(git);
  const tag = nomeTagMarca(workflowId);

  try {
    const saida = git(['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]);
    if (typeof saida !== 'string') return null;
    const commit = saida.trim();
    return commit || null;
  } catch (erro) {
    if (erro && erro.code === 'ENOENT') throw erro;
    return null;
  }
}

// Cria ou move a tag no-ar/<workflowId> para o commit indicado (apenas localmente).
function gravarMarca(git, workflowId, commit) {
  validarGit(git);
  const tag = nomeTagMarca(workflowId);
  const commitValido = validarCommit(commit);
  git(['tag', '-f', tag, commitValido]);
}

// Lista todas as marcas no-ar/<workflowId> como mapa { 'no-ar/<id>': '<commit>' }.
function listarMarcas(git) {
  validarGit(git);
  const saida = git([
    'for-each-ref',
    '--format=%(refname:short) %(if)%(*objectname)%(then)%(*objectname)%(else)%(objectname)%(end)',
    `refs/tags/${PREFIXO_MARCA}*`,
  ]);

  const mapa = {};
  if (typeof saida !== 'string' || !saida.trim()) return mapa;

  for (const linha of saida.split(/\r?\n/)) {
    const limpa = linha.trim();
    if (!limpa) continue;
    const partes = limpa.split(/\s+/);
    if (partes.length < 2) continue;
    const [tag, commit] = partes;
    if (tag.startsWith(PREFIXO_MARCA) && commit) {
      mapa[tag] = commit;
    }
  }

  return mapa;
}

module.exports = {
  PREFIXO_MARCA,
  nomeTagMarca,
  lerMarca,
  gravarMarca,
  listarMarcas,
};
