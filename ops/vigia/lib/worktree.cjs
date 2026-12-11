'use strict';
// Prepara uma worktree git para rodar build e testes (exports de workflows e app/node_modules).

const fs = require('node:fs');
const path = require('node:path');

function exigirCaminho(valor, nome) {
  if (typeof valor !== 'string' || !valor.trim()) {
    throw new Error(`${nome} é obrigatório para preparar worktree`);
  }
  return path.resolve(valor.trim());
}

function ehArquivoJson(fsImpl, caminhoCompleto, nome) {
  if (typeof nome !== 'string' || !nome.endsWith('.json')) return false;
  if (typeof fsImpl.statSync !== 'function') return true;
  try {
    return fsImpl.statSync(caminhoCompleto).isFile();
  } catch {
    return false;
  }
}

function destinoJaExiste(fsImpl, caminho) {
  if (typeof fsImpl.lstatSync === 'function') {
    try {
      fsImpl.lstatSync(caminho);
      return true;
    } catch (erro) {
      if (erro && erro.code === 'ENOENT') return false;
      throw erro;
    }
  }
  return Boolean(fsImpl.existsSync(caminho));
}

function copiarWorkflows(repoResolvido, worktreeResolvida, fsImpl) {
  const origemWorkflows = path.join(repoResolvido, 'n8n', 'workflows');
  if (!fsImpl.existsSync(origemWorkflows)) return;

  const destinoWorkflows = path.join(worktreeResolvida, 'n8n', 'workflows');
  const entradas = fsImpl.readdirSync(origemWorkflows);
  const arquivosJson = [];

  for (const nome of entradas) {
    const origemArquivo = path.join(origemWorkflows, nome);
    if (ehArquivoJson(fsImpl, origemArquivo, nome)) {
      arquivosJson.push({ nome, origemArquivo });
    }
  }

  if (arquivosJson.length === 0) return;

  fsImpl.mkdirSync(destinoWorkflows, { recursive: true });
  for (const { nome, origemArquivo } of arquivosJson) {
    fsImpl.copyFileSync(origemArquivo, path.join(destinoWorkflows, nome));
  }
}

function linkarNodeModules(repoResolvido, worktreeResolvida, fsImpl, plataforma) {
  const origemNodeModules = path.join(repoResolvido, 'app', 'node_modules');
  if (!fsImpl.existsSync(origemNodeModules)) return origemNodeModules;

  const destinoApp = path.join(worktreeResolvida, 'app');
  const destinoNodeModules = path.join(destinoApp, 'node_modules');

  if (!destinoJaExiste(fsImpl, destinoNodeModules)) {
    fsImpl.mkdirSync(destinoApp, { recursive: true });
    // Windows usa junction (sem exigir elevação); Linux/macOS usam link simbólico de diretório.
    const tipoLink = plataforma === 'win32' ? 'junction' : 'dir';
    fsImpl.symlinkSync(origemNodeModules, destinoNodeModules, tipoLink);
  }

  return origemNodeModules;
}

// Copia n8n/workflows/*.json, cria link para app/node_modules e devolve MAGIA_TEST_MODULES.
function prepararWorktree({
  repoDir,
  worktreeDir,
  fsImpl = fs,
  plataforma = process.platform,
} = {}) {
  const repoResolvido = exigirCaminho(repoDir, 'repoDir');
  const worktreeResolvida = exigirCaminho(worktreeDir, 'worktreeDir');

  copiarWorkflows(repoResolvido, worktreeResolvida, fsImpl);
  const origemNodeModules = linkarNodeModules(repoResolvido, worktreeResolvida, fsImpl, plataforma);

  return {
    env: {
      MAGIA_TEST_MODULES: origemNodeModules,
    },
  };
}

module.exports = {
  prepararWorktree,
};
