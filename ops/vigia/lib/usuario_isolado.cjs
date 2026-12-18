'use strict';
// Claude em outro usuário do sistema. O sandbox do Claude (bubblewrap) não consegue criar namespaces no
// container do Easypanel e, sem ele, os comandos do investigador ficariam com o usuário do serviço, que
// enxerga todas as senhas. Com NORIA_VIGIA_USUARIO_CLAUDE, o claude roda como esse usuário via sudo
// (o Dockerfile só permite vigia → investigador). Ele não lê /proc/<pid>/environ do serviço, nem a
// pasta de estado e credenciais (NORIA_VIGIA_HOME, 700), nem a home do vigia. Divide com o serviço,
// pelo grupo, só o repositório, as worktrees, os pacotes do caso e a cópia do simulador.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const NOME_VALIDO = /^[a-z_][a-z0-9_-]{0,31}$/;
const USUARIOS_PROIBIDOS = new Set(['root', 'vigia']);

function lerUsuarioIsolado(env = {}) {
  const usuario = typeof env.NORIA_VIGIA_USUARIO_CLAUDE === 'string' ? env.NORIA_VIGIA_USUARIO_CLAUDE.trim() : '';
  if (!usuario) return null;
  if (!NOME_VALIDO.test(usuario) || USUARIOS_PROIBIDOS.has(usuario)) {
    throw new Error('NORIA_VIGIA_USUARIO_CLAUDE: usuário isolado inválido');
  }
  const home = `/home/${usuario}`;
  const binario = typeof env.NORIA_VIGIA_CLAUDE_BIN === 'string' ? env.NORIA_VIGIA_CLAUDE_BIN.trim() : '';
  return { usuario, home, claudeBin: binario || `${home}/.local/bin/claude` };
}

// Segredos vão pelo ambiente (--preserve-env), nunca nos argumentos: a linha de comando é visível a todos.
// PATH fica com o secure_path do sudo; HOME passa a ser a do usuário isolado.
function comoUsuarioIsolado(chamada, isolado) {
  if (!isolado) return chamada;
  const env = { ...chamada.env, HOME: isolado.home };
  const chaves = Object.keys(chamada.env || {}).filter((chave) => chave !== 'PATH' && chave !== 'HOME').sort();
  return {
    ...chamada,
    comando: 'sudo',
    args: [
      '-n', '-H', '-u', isolado.usuario,
      ...(chaves.length > 0 ? [`--preserve-env=${chaves.join(',')}`] : []),
      '--', isolado.claudeBin, ...chamada.args,
    ],
    env,
    isolado,
  };
}

// O serviço não pode mandar SIGKILL a processos de outro usuário: quem mata o grupo é o próprio isolado.
function argsMatarGrupo(isolado, pid) {
  return ['-n', '-u', isolado.usuario, '--', '/usr/bin/kill', '-KILL', '--', `-${pid}`];
}

// Na subida do serviço (Linux, com usuário isolado): arquivos novos saem legíveis e graváveis pelo grupo,
// o estado do vigia fica só dele e o repositório passa a ser do grupo, para o commit do investigador.
function prepararPermissoesIsoladas({
  vigiaHome,
  repoDir,
  pastasDeTrabalho = [],
  fsImpl = fs,
  execFileSyncImpl = execFileSync,
  definirUmask = (valor) => process.umask(valor),
} = {}) {
  definirUmask(0o007);
  if (vigiaHome && fsImpl.existsSync(vigiaHome)) fsImpl.chmodSync(vigiaHome, 0o700);
  for (const pasta of pastasDeTrabalho.filter(Boolean)) {
    fsImpl.mkdirSync(pasta, { recursive: true });
    fsImpl.chmodSync(pasta, 0o770);
  }
  // Só roda no container Linux: caminhos POSIX.
  if (repoDir && fsImpl.existsSync(path.posix.join(repoDir, '.git'))) {
    execFileSyncImpl('git', ['-C', repoDir, 'config', 'core.sharedRepository', 'group'], { stdio: 'ignore' });
    execFileSyncImpl('chmod', ['-R', 'g+rwX', repoDir], { stdio: 'ignore' });
    // .local guarda dados locais do repositório que o investigador não deve ler.
    const local = path.posix.join(repoDir, '.local');
    if (fsImpl.existsSync(local)) execFileSyncImpl('chmod', ['-R', 'go-rwx', local], { stdio: 'ignore' });
  }
}

// O pacote do caso é lido pelo investigador: com usuário isolado, o grupo também lê.
function modoPacote(env = {}) {
  return lerUsuarioIsolado(env) ? 0o640 : 0o600;
}

module.exports = { lerUsuarioIsolado, comoUsuarioIsolado, argsMatarGrupo, prepararPermissoesIsoladas, modoPacote };
