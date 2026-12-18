'use strict';
// Commit da correção feito pelo vigia. O investigador roda em outro usuário e só escreve na pasta de
// trabalho da worktree; o repositório (hooks, config, refs e objetos) é só do vigia. Aqui o vigia:
// - acha a worktree da branch pela lista do próprio repositório (não confia no arquivo .git dela);
// - usa a pasta administrativa da worktree, que é dele, com hooks e fsmonitor desligados;
// - recusa links, submódulos e arquivos protegidos (o próprio vigia, o gerador, a validação e configurações).

const fs = require('node:fs');
const path = require('node:path');

const IDENTIDADE = ['-c', 'user.name=Vigia NORIA', '-c', 'user.email=vigia@noria.invalid'];

// Saídas locais que nunca entram na correção.
const EXCLUSOES = [
  ':(exclude,glob)clients/*/simulador/**',
  ':(exclude,glob)**/node_modules',
  ':(exclude,glob)**/node_modules/**',
  ':(exclude)n8n/workflows',
];

const ARQUIVOS_PROTEGIDOS = [
  /^ops\//,
  /^\.github\//,
  /^\.husky\//,
  /^\.claude\//,
  /^\.agents\//,
  /(^|\/)\.gitattributes$/,
  /(^|\/)\.gitmodules$/,
  /(^|\/)package(-lock)?\.json$/,
  /^scripts\/build_noria_workflows\.cjs$/,
  /^scripts\/validate_noria_release\.cjs$/,
  /^(AGENTS|CLAUDE)\.md$/,
];

// Lê a saída de `git diff --raw -z --no-renames` e devolve o que impede a correção.
function problemasNoDiff(rawZ) {
  const partes = String(rawZ || '').split('\0');
  const problemas = [];
  for (let i = 0; i + 1 < partes.length; i += 2) {
    const meta = partes[i].trim();
    const caminho = partes[i + 1];
    if (!meta.startsWith(':') || !caminho) continue;
    const modoNovo = meta.slice(1).split(/\s+/)[1];
    if (modoNovo === '120000') problemas.push(`link simbólico: ${caminho}`);
    else if (modoNovo === '160000') problemas.push(`submódulo: ${caminho}`);
    if (ARQUIVOS_PROTEGIDOS.some((regra) => regra.test(caminho))) problemas.push(`arquivo protegido: ${caminho}`);
  }
  return problemas;
}

function localizarWorktreeDaBranch(git, branch) {
  const alvo = `branch refs/heads/${branch}`;
  for (const bloco of String(git(['worktree', 'list', '--porcelain'])).split(/\r?\n\r?\n/)) {
    const linhas = bloco.split(/\r?\n/);
    if (!linhas.includes(alvo)) continue;
    const linha = linhas.find((l) => l.startsWith('worktree '));
    if (linha) return linha.slice('worktree '.length);
  }
  return null;
}

// Pasta administrativa (<git-common-dir>/worktrees/<nome>) cujo `gitdir` aponta para esta worktree.
function pastaAdministrativa(git, worktree, fsImpl = fs) {
  const comum = String(git(['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
  const raiz = path.join(comum, 'worktrees');
  const esperado = path.resolve(worktree, '.git');
  for (const nome of fsImpl.readdirSync(raiz)) {
    const arquivo = path.join(raiz, nome, 'gitdir');
    if (!fsImpl.existsSync(arquivo)) continue;
    if (path.resolve(fsImpl.readFileSync(arquivo, 'utf8').trim()) === esperado) return path.join(raiz, nome);
  }
  throw new Error(`worktree sem pasta administrativa no repositório: ${worktree}`);
}

// Grava, como vigia, o que ficou pendente na worktree da branch. Devolve se houve commit.
function registrarCommitPendente({ git, branch, mensagem, fsImpl = fs }) {
  const worktree = localizarWorktreeDaBranch(git, branch);
  if (!worktree) throw new Error(`branch sem worktree: ${branch}`);
  const admin = pastaAdministrativa(git, worktree, fsImpl);
  const naWorktree = (args) => git([
    '--git-dir', admin, '--work-tree', worktree,
    '-c', `core.hooksPath=${path.join(admin, 'hooks-desligados')}`,
    '-c', 'core.fsmonitor=false',
    ...args,
  ], { cwd: worktree });

  naWorktree(['add', '-A', '--', '.', ...EXCLUSOES]);
  const problemas = problemasNoDiff(naWorktree(['diff', '--cached', '--raw', '-z', '--no-renames']));
  if (problemas.length > 0) {
    naWorktree(['reset', '-q']);
    throw new Error(`correção recusada: ${problemas.join('; ')}`);
  }
  if (String(naWorktree(['diff', '--cached', '--name-only'])).trim() === '') return false;
  naWorktree([...IDENTIDADE, 'commit', '-q', '--no-verify', '-m', mensagem]);
  return true;
}

module.exports = { problemasNoDiff, localizarWorktreeDaBranch, registrarCommitPendente, ARQUIVOS_PROTEGIDOS };
