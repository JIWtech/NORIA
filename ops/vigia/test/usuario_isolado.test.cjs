'use strict';

// O sandbox do Claude (bubblewrap) não sobe no container do Easypanel, e sem ele nenhum comando do
// investigador roda. Em vez de liberar comandos no usuário do serviço, que enxerga todas as senhas,
// o Claude roda como outro usuário do sistema (NORIA_VIGIA_USUARIO_CLAUDE), via sudo restrito:
// ele não lê o ambiente do serviço (/proc/<pid>/environ é só do dono), nem a pasta de estado e
// credenciais do vigia, nem a home do vigia.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  lerUsuarioIsolado,
  comoUsuarioIsolado,
  argsMatarGrupo,
  prepararPermissoesIsoladas,
  modoPacote,
} = require('../lib/usuario_isolado.cjs');
const { montarChamada, executarProcesso } = require('../lib/investigador.cjs');
const { montarChamadaConversa } = require('../lib/conversa_claude.cjs');

const ENV_BASE = {
  PATH: '/usr/local/bin:/usr/bin:/bin',
  HOME: '/home/vigia',
  CLAUDE_CODE_OAUTH_TOKEN: 'oauth-secreto-123',
  GEMINI_API_KEY: 'gemini-secreto-456',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-secreto',
  NORIA_VIGIA_HOME: '/dados/vigia',
  NORIA_VIGIA_USUARIO_CLAUDE: 'investigador',
};

function valorFlag(args, flag) {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
}

function ambienteTemporario() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'teste-isolado-'));
  const worktree = path.join(base, 'worktree');
  const tempDir = path.join(base, 'temp');
  fs.mkdirSync(worktree, { recursive: true });
  fs.mkdirSync(tempDir, { recursive: true });
  return { base, worktree, tempDir };
}

test('sem NORIA_VIGIA_USUARIO_CLAUDE o Claude roda direto, como antes', () => {
  assert.equal(lerUsuarioIsolado({}), null);
  assert.equal(lerUsuarioIsolado({ NORIA_VIGIA_USUARIO_CLAUDE: '  ' }), null);
});

test('lê o usuário isolado, a home e o binário do claude', () => {
  assert.deepEqual(lerUsuarioIsolado({ NORIA_VIGIA_USUARIO_CLAUDE: 'investigador' }), {
    usuario: 'investigador', home: '/home/investigador', claudeBin: '/home/investigador/.local/bin/claude',
  });
  assert.equal(
    lerUsuarioIsolado({ NORIA_VIGIA_USUARIO_CLAUDE: 'investigador', NORIA_VIGIA_CLAUDE_BIN: '/opt/claude' }).claudeBin,
    '/opt/claude',
  );
  assert.throws(() => lerUsuarioIsolado({ NORIA_VIGIA_USUARIO_CLAUDE: 'root' }), /usuário isolado inválido/);
  assert.throws(() => lerUsuarioIsolado({ NORIA_VIGIA_USUARIO_CLAUDE: 'a b;rm' }), /usuário isolado inválido/);
});

test('a chamada vira sudo para o usuário isolado, com segredos só no ambiente e nunca nos argumentos', () => {
  const isolado = lerUsuarioIsolado(ENV_BASE);
  const chamada = comoUsuarioIsolado({
    comando: 'claude', args: ['-p', 'oi'], cwd: '/tmp/w',
    env: { PATH: ENV_BASE.PATH, HOME: '/home/vigia', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-secreto-123', SIM_MAX_CHAMADAS: '5' },
  }, isolado);

  assert.equal(chamada.comando, 'sudo');
  assert.deepEqual(chamada.args, [
    '-n', '-H', '-u', 'investigador',
    '--preserve-env=CLAUDE_CODE_OAUTH_TOKEN,SIM_MAX_CHAMADAS',
    '--', '/home/investigador/.local/bin/claude', '-p', 'oi',
  ]);
  assert.equal(chamada.args.join(' ').includes('oauth-secreto-123'), false);
  assert.equal(chamada.env.CLAUDE_CODE_OAUTH_TOKEN, 'oauth-secreto-123');
  assert.equal(chamada.env.HOME, '/home/investigador');
  assert.deepEqual(chamada.isolado, isolado);
});

test('matar o grupo do Claude isolado passa pelo próprio usuário isolado', () => {
  assert.deepEqual(argsMatarGrupo(lerUsuarioIsolado(ENV_BASE), 4321), [
    '-n', '-u', 'investigador', '--', '/usr/bin/kill', '-KILL', '--', '-4321',
  ]);
});

test('investigação com usuário isolado: sudo, sandbox do sistema desligado e configurações legíveis pelo grupo', () => {
  const { worktree, tempDir } = ambienteTemporario();
  const chmods = [];
  const fsEspiao = { ...fs, chmodSync: (alvo, modo) => { chmods.push([alvo, modo]); } };
  const chamada = montarChamada({
    worktree, pacoteArquivo: '/tmp/pacote.json', tetoUsd: 2, simuladorDir: '/tmp/noria-simulador',
    tempDir, env: ENV_BASE, fsImpl: fsEspiao, resolverGitCommonDir: () => null,
  });
  try {
    assert.equal(chamada.comando, 'sudo');
    assert.equal(chamada.args.includes('/home/investigador/.local/bin/claude'), true);
    assert.equal(chamada.env.SUPABASE_SERVICE_ROLE_KEY, undefined);
    const settings = JSON.parse(fs.readFileSync(valorFlag(chamada.args, '--settings'), 'utf8'));
    assert.equal(settings.sandbox.enabled, false);
    assert.ok(settings.permissions.deny.includes('Read(/dados/vigia/**)'));
    for (const regra of ['Bash(node -e*)', 'Bash(node --eval*)', 'Bash(node -p*)', 'Bash(sudo *)', 'Bash(git config*)', 'Bash(git push*)']) {
      assert.ok(settings.permissions.deny.includes(regra), `faltou negar ${regra}`);
    }
    // A pasta e o arquivo de configuração ficam legíveis pelo grupo, não pelo resto.
    assert.deepEqual(chmods.map(([, modo]) => modo), [0o750, 0o640]);
  } finally {
    chamada.limpar();
  }
});

test('sem usuário isolado o sandbox do sistema continua obrigatório', () => {
  const { worktree, tempDir } = ambienteTemporario();
  const env = { ...ENV_BASE };
  delete env.NORIA_VIGIA_USUARIO_CLAUDE;
  const chamada = montarChamada({
    worktree, pacoteArquivo: '/tmp/pacote.json', tetoUsd: 2, tempDir, env, resolverGitCommonDir: () => null,
  });
  try {
    assert.equal(chamada.comando, 'claude');
    const settings = JSON.parse(fs.readFileSync(valorFlag(chamada.args, '--settings'), 'utf8'));
    assert.equal(settings.sandbox.enabled, true);
    assert.equal(settings.sandbox.failIfUnavailable, true);
  } finally {
    chamada.limpar();
  }
});

test('conversa com usuário isolado também roda via sudo, com o sandbox do sistema desligado', () => {
  const { worktree, tempDir } = ambienteTemporario();
  const chamada = montarChamadaConversa({
    modo: 'pergunta', worktree, mensagens: [{ autor: 'Ana', texto: 'oi' }], tetoUsd: 1, tempDir,
    env: ENV_BASE, gitCommonDir: '/dados/repo/.git', repoDir: '/dados/repo', fsImpl: { ...fs, chmodSync: () => {} },
  });
  try {
    assert.equal(chamada.comando, 'sudo');
    const settings = JSON.parse(fs.readFileSync(valorFlag(chamada.args, '--settings'), 'utf8'));
    assert.equal(settings.sandbox.enabled, false);
    assert.ok(settings.permissions.deny.includes('Edit'));
  } finally {
    chamada.limpar();
  }
});

test('ao forçar o fim do Claude isolado, mata o grupo como o usuário isolado', async () => {
  const isolado = lerUsuarioIsolado(ENV_BASE);
  const spawns = [];
  const sinais = [];
  const { EventEmitter } = require('node:events');
  const filho = new EventEmitter();
  filho.pid = 777;
  filho.stdout = new EventEmitter();
  filho.stderr = new EventEmitter();
  filho.kill = () => {};
  const spawnImpl = (comando, args) => {
    spawns.push([comando, args]);
    if (spawns.length === 1) return filho;
    const auxiliar = new EventEmitter();
    auxiliar.on = () => auxiliar;
    auxiliar.unref = () => {};
    return auxiliar;
  };
  const controle = new AbortController();
  const promessa = executarProcesso(
    { comando: 'sudo', args: [], env: {}, cwd: '.', isolado },
    { signal: controle.signal, spawnImpl, matar: (pid, sinal) => sinais.push([pid, sinal]), plataforma: 'linux', graceKillMs: 5 },
  );
  controle.abort();
  await new Promise((r) => setTimeout(r, 30));
  filho.emit('close', null);
  await promessa;

  assert.deepEqual(sinais[0], [-777, 'SIGTERM']);
  assert.deepEqual(spawns[1], ['sudo', argsMatarGrupo(isolado, 777)]);
});

test('na subida, prepara as permissões: estado só do vigia, pastas de trabalho e repositório do grupo', () => {
  const chamadas = [];
  const fsFalso = {
    existsSync: (alvo) => alvo !== '/dados/repo/.local',
    mkdirSync: (alvo) => chamadas.push(['mkdir', alvo]),
    chmodSync: (alvo, modo) => chamadas.push(['chmod', alvo, modo.toString(8)]),
  };
  const comandos = [];
  let umask = null;
  prepararPermissoesIsoladas({
    vigiaHome: '/dados/vigia', repoDir: '/dados/repo',
    pastasDeTrabalho: ['/tmp/noria-vigia-worktrees', '/tmp/noria-vigia-pacotes', '/tmp/noria-simulador'],
    fsImpl: fsFalso,
    execFileSyncImpl: (cmd, args) => comandos.push([cmd, ...args]),
    definirUmask: (valor) => { umask = valor; },
  });

  assert.equal(umask, 0o007);
  assert.ok(chamadas.some((c) => c[0] === 'chmod' && c[1] === '/dados/vigia' && c[2] === '700'));
  for (const pasta of ['/tmp/noria-vigia-worktrees', '/tmp/noria-vigia-pacotes', '/tmp/noria-simulador']) {
    assert.ok(chamadas.some((c) => c[0] === 'chmod' && c[1] === pasta && c[2] === '770'), pasta);
  }
  assert.deepEqual(comandos, [
    ['git', '-C', '/dados/repo', 'config', 'core.sharedRepository', 'group'],
    ['chmod', '-R', 'g+rwX', '/dados/repo'],
  ]);
});

test('pacote do caso: só do vigia sem usuário isolado; legível pelo grupo com ele', () => {
  assert.equal(modoPacote({}), 0o600);
  assert.equal(modoPacote(ENV_BASE), 0o640);
});

test('o serviço prepara as permissões ao subir só quando há usuário isolado', async () => {
  const { iniciarServico } = require('../servico.cjs');
  const preparos = [];
  const subir = (envExtra) => iniciarServico({
    env: { NORIA_VIGIA_SILENCIO: 'desligado', NORIA_VIGIA_WEBHOOK_TOKEN: 'tok-iso', ...envExtra },
    porta: 0, host: '127.0.0.1',
    criarProcessadorImpl: () => async () => {},
    executarChecagemImpl: async () => {},
    prepararPermissoesImpl: (opcoes) => preparos.push(opcoes),
    setTimeoutImpl: () => 1, clearTimeoutImpl: () => {},
    registrarSinal: () => {}, removerSinal: () => {}, aoLog: () => {}, aoErro: () => {},
  });

  const sem = await subir({});
  await sem.desligar();
  assert.equal(preparos.length, 0);

  const com = await subir({
    NORIA_VIGIA_USUARIO_CLAUDE: 'investigador', NORIA_VIGIA_HOME: '/dados/vigia', NORIA_VIGIA_REPO: '/dados/repo',
    NORIA_VIGIA_WORKTREES_DIR: '/tmp/w', NORIA_VIGIA_PACOTES_DIR: '/tmp/p', NORIA_SIMULADOR_DIR: '/tmp/s',
  });
  await com.desligar();
  assert.equal(preparos.length, 1);
  assert.equal(path.resolve(preparos[0].vigiaHome), path.resolve('/dados/vigia'));
  assert.equal(path.resolve(preparos[0].repoDir), path.resolve('/dados/repo'));
  assert.deepEqual(preparos[0].pastasDeTrabalho.map((p) => path.resolve(p)), ['/tmp/w', '/tmp/p', '/tmp/s'].map((p) => path.resolve(p)));
});

test('Dockerfile cria o usuário isolado sem senha de root e o sudo só vai do vigia para ele', () => {
  const dockerfile = fs.readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8');
  assert.match(dockerfile, /useradd[^\n]*-g vigia[^\n]*investigador/);
  assert.match(dockerfile, /vigia ALL=\(investigador\) NOPASSWD:SETENV: ALL/);
  assert.doesNotMatch(dockerfile, /ALL=\((ALL|root)/);
  assert.match(dockerfile, /visudo -cf/);
  assert.match(dockerfile, /NORIA_VIGIA_USUARIO_CLAUDE=investigador/);
  assert.match(dockerfile, /NORIA_SIMULADOR_DIR=\/tmp\/noria-simulador/);
  assert.match(dockerfile, /chmod 700 \/home\/vigia/);
});
