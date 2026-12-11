'use strict';
// Resolução centralizada dos caminhos de estado, travas, pacotes, worktrees e repositório do vigia.

const os = require('node:os');
const path = require('node:path');

const RAIZ_REPO_PADRAO = path.resolve(__dirname, '..', '..', '..');

function lerTextoEnv(env, nome) {
  const valor = env[nome];
  if (typeof valor !== 'string') return '';
  return valor.trim();
}

// Resolve em um único lugar os diretórios e arquivos usados pelo vigia e pelo publicador.
function resolverCaminhos(
  env = process.env,
  {
    homedir = os.homedir,
    tmpdir = os.tmpdir,
    raizPadrao = RAIZ_REPO_PADRAO,
  } = {},
) {
  const origem = env && typeof env === 'object' ? env : {};

  const repoDir = path.resolve(
    lerTextoEnv(origem, 'NORIA_VIGIA_REPO_DIR') ||
      lerTextoEnv(origem, 'NORIA_VIGIA_REPO') ||
      raizPadrao,
  );
  const vigiaHome = path.resolve(
    lerTextoEnv(origem, 'NORIA_VIGIA_HOME') || path.join(homedir(), '.noria-vigia'),
  );
  const estadoArquivo = path.resolve(
    lerTextoEnv(origem, 'NORIA_VIGIA_ESTADO_ARQUIVO') || path.join(vigiaHome, 'estado.json'),
  );
  // Trava da rodada: uma checagem por vez.
  const travaArquivo = path.resolve(
    lerTextoEnv(origem, 'NORIA_VIGIA_TRAVA_ARQUIVO') || path.join(vigiaHome, 'vigia.lock'),
  );
  // Trava curta de leitura e gravação do estado; o padrão é o mesmo de atualizarEstado.
  const travaEstadoArquivo = path.resolve(
    lerTextoEnv(origem, 'NORIA_VIGIA_TRAVA_ESTADO') || `${estadoArquivo}.lock`,
  );
  // Trava de cada comando git no clone compartilhado entre vigia e publicador.
  const travaGitArquivo = path.resolve(
    lerTextoEnv(origem, 'NORIA_VIGIA_TRAVA_GIT') || path.join(vigiaHome, 'git.trava'),
  );
  // Pacotes e worktrees ficam fora de vigiaHome, cuja leitura é bloqueada no sandbox do investigador.
  const pacotesDir = path.resolve(
    lerTextoEnv(origem, 'NORIA_VIGIA_PACOTES_DIR') || path.join(tmpdir(), 'noria-vigia-pacotes'),
  );
  const worktreesDir = path.resolve(
    lerTextoEnv(origem, 'NORIA_VIGIA_WORKTREES_DIR') || path.join(tmpdir(), 'noria-vigia-worktrees'),
  );

  return {
    vigiaHome,
    estadoArquivo,
    travaArquivo,
    travaEstadoArquivo,
    travaGitArquivo,
    pacotesDir,
    worktreesDir,
    repoDir,
  };
}

module.exports = {
  resolverCaminhos,
};
