'use strict';
// Claude e código vindo da correção em outro usuário do sistema. O sandbox do Claude (bubblewrap) não cria
// namespaces no container do Easypanel. Com NORIA_VIGIA_USUARIO_CLAUDE, o claude — e o gerador e a validação
// que rodam o código da correção — rodam como esse usuário via sudo (o Dockerfile só permite
// vigia → investigador). Ele não lê /proc/<pid>/environ do serviço, nem a pasta de estado e credenciais
// (NORIA_VIGIA_HOME, 700), nem a home do vigia, e não grava no repositório: hooks, config, refs e objetos
// são só do vigia, que grava o commit da correção (commit_vigia.cjs). Ele escreve só na pasta de trabalho
// da sua worktree (liberada pelo vigia) e na cópia do simulador.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const NOME_VALIDO = /^[a-z_][a-z0-9_-]{0,31}$/;
const USUARIOS_PROIBIDOS = new Set(['root', 'vigia']);
const PARECE_SEGREDO = /KEY|TOKEN|SECRET|SENHA|PASSWORD|SERVICE_ROLE|CREDENTIAL/i;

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
function argsSudo(isolado, env, binario, args) {
  const chaves = Object.keys(env || {}).filter((chave) => chave !== 'PATH' && chave !== 'HOME').sort();
  return [
    '-n', '-H', '-u', isolado.usuario,
    ...(chaves.length > 0 ? [`--preserve-env=${chaves.join(',')}`] : []),
    '--', binario, ...args,
  ];
}

function comandoIsolado(isolado, binario, args, env) {
  if (!isolado) return { comando: binario, args, env };
  return { comando: 'sudo', args: argsSudo(isolado, env, binario, args), env: { ...env, HOME: isolado.home } };
}

function comoUsuarioIsolado(chamada, isolado) {
  if (!isolado) return chamada;
  return {
    ...chamada,
    comando: 'sudo',
    args: argsSudo(isolado, chamada.env, isolado.claudeBin, chamada.args),
    env: { ...chamada.env, HOME: isolado.home },
    isolado,
  };
}

// Ambiente do gerador e da validação: nada do vigia nem nada que pareça senha.
function ambienteDeBuild(env = {}, extra = {}) {
  const ambiente = {};
  for (const chave of ['PATH', 'HOME', 'LANG', 'TZ']) {
    if (typeof env[chave] === 'string') ambiente[chave] = env[chave];
  }
  for (const [chave, valor] of Object.entries(env)) {
    if (chave.startsWith('NORIA_') && !chave.startsWith('NORIA_VIGIA_') && !PARECE_SEGREDO.test(chave)) {
      ambiente[chave] = valor;
    }
  }
  delete ambiente.NORIA_SIMULADOR_DIR;
  return { ...ambiente, ...extra };
}

// O serviço não pode mandar SIGKILL a processos de outro usuário: quem mata o grupo é o próprio isolado.
function argsMatarGrupo(isolado, pid) {
  return ['-n', '-u', isolado.usuario, '--', '/usr/bin/kill', '-KILL', '--', `-${pid}`];
}

// Só a pasta de trabalho: o arquivo .git dela aponta para a pasta administrativa, que continua do vigia.
// O chmod -R não segue links (app/node_modules aponta para o repositório).
function liberarParaGrupo(pasta, { execFileSyncImpl = execFileSync } = {}) {
  execFileSyncImpl('chmod', ['-R', 'g+rwX', pasta], { stdio: 'ignore' });
}

// Na subida do serviço (Linux, com usuário isolado).
// - estado e credenciais: só do vigia;
// - pastas do vigia (worktrees, pacotes): o grupo lê, mas não cria nem troca nada;
// - pastas compartilhadas (simulador): o grupo grava, com sticky para não apagar o que é do vigia;
// - repositório: nunca gravável pelo grupo.
function prepararPermissoesIsoladas({
  vigiaHome,
  repoDir,
  codigoDir,
  pastasSoLeitura = [],
  pastasCompartilhadas = [],
  fsImpl = fs,
  execFileSyncImpl = execFileSync,
} = {}) {
  // Código do próprio serviço: o pacote (git archive) traz pastas 775, graváveis pelo grupo do investigador.
  if (codigoDir && fsImpl.existsSync(codigoDir)) execFileSyncImpl('chmod', ['-R', 'go-w', codigoDir], { stdio: 'ignore' });
  if (vigiaHome && fsImpl.existsSync(vigiaHome)) fsImpl.chmodSync(vigiaHome, 0o700);
  for (const pasta of pastasSoLeitura.filter(Boolean)) {
    fsImpl.mkdirSync(pasta, { recursive: true });
    fsImpl.chmodSync(pasta, 0o750);
  }
  for (const pasta of pastasCompartilhadas.filter(Boolean)) {
    fsImpl.mkdirSync(pasta, { recursive: true });
    fsImpl.chmodSync(pasta, 0o1770);
  }
  // Só roda no container Linux: caminhos POSIX.
  if (repoDir && fsImpl.existsSync(path.posix.join(repoDir, '.git'))) {
    execFileSyncImpl('chmod', ['-R', 'go-w', repoDir], { stdio: 'ignore' });
    // .local guarda dados locais do repositório que o investigador não deve ler.
    const local = path.posix.join(repoDir, '.local');
    if (fsImpl.existsSync(local)) execFileSyncImpl('chmod', ['-R', 'go-rwx', local], { stdio: 'ignore' });
  }
}

// O pacote do caso é lido pelo investigador: com usuário isolado, o grupo também lê.
function modoPacote(env = {}) {
  return lerUsuarioIsolado(env) ? 0o640 : 0o600;
}

module.exports = {
  lerUsuarioIsolado,
  comoUsuarioIsolado,
  comandoIsolado,
  ambienteDeBuild,
  argsMatarGrupo,
  liberarParaGrupo,
  prepararPermissoesIsoladas,
  modoPacote,
};
