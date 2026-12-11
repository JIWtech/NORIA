'use strict';
// Testes unitários do preparo de worktree para build e testes (R2-A item 1).

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { prepararWorktree } = require('../lib/worktree.cjs');

const dirsCriados = [];

function criarDirTemporario(prefixo = 'noria-vigia-wt-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefixo));
  dirsCriados.push(dir);
  return dir;
}

afterEach(() => {
  while (dirsCriados.length > 0) {
    const dir = dirsCriados.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('prepararWorktree (lib/worktree.cjs)', () => {
  it('copia n8n/workflows/*.json para a worktree e ignora arquivos não JSON', () => {
    const base = criarDirTemporario();
    const repoDir = path.join(base, 'repo');
    const worktreeDir = path.join(base, 'wt');

    fs.mkdirSync(path.join(repoDir, 'n8n', 'workflows', 'subpasta.json'), { recursive: true });
    fs.mkdirSync(worktreeDir, { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'n8n', 'workflows', 'NORIA-CORE--wf1.json'),
      '{"id":"wf1"}\n',
      'utf8',
    );
    fs.writeFileSync(
      path.join(repoDir, 'n8n', 'workflows', 'NORIA-EXT--wf2.json'),
      '{"id":"wf2"}\n',
      'utf8',
    );
    fs.writeFileSync(path.join(repoDir, 'n8n', 'workflows', 'LEIAME.md'), '# ignorar\n', 'utf8');

    const resultado = prepararWorktree({ repoDir, worktreeDir });

    const dirDestino = path.join(worktreeDir, 'n8n', 'workflows');
    assert.deepEqual(fs.readdirSync(dirDestino).sort(), [
      'NORIA-CORE--wf1.json',
      'NORIA-EXT--wf2.json',
    ]);
    assert.equal(
      fs.readFileSync(path.join(dirDestino, 'NORIA-CORE--wf1.json'), 'utf8'),
      '{"id":"wf1"}\n',
    );
    assert.deepEqual(resultado, {
      env: { MAGIA_TEST_MODULES: path.join(path.resolve(repoDir), 'app', 'node_modules') },
    });
  });

  it('cria link real para app/node_modules na worktree e devolve MAGIA_TEST_MODULES', () => {
    const base = criarDirTemporario();
    const repoDir = path.join(base, 'repo');
    const worktreeDir = path.join(base, 'wt');
    const moduloMarcador = path.join(repoDir, 'app', 'node_modules', 'typescript');

    fs.mkdirSync(moduloMarcador, { recursive: true });
    fs.writeFileSync(path.join(moduloMarcador, 'index.js'), 'module.exports = {};\n', 'utf8');
    fs.mkdirSync(worktreeDir, { recursive: true });

    const resultado = prepararWorktree({ repoDir, worktreeDir });

    const linkCriado = path.join(worktreeDir, 'app', 'node_modules');
    assert.equal(fs.lstatSync(linkCriado).isSymbolicLink(), true);
    assert.equal(
      fs.readFileSync(path.join(linkCriado, 'typescript', 'index.js'), 'utf8'),
      'module.exports = {};\n',
    );
    assert.equal(
      resultado.env.MAGIA_TEST_MODULES,
      path.join(path.resolve(repoDir), 'app', 'node_modules'),
    );

    // Remover a worktree não pode remover os arquivos reais em repoDir/app/node_modules.
    fs.rmSync(worktreeDir, { recursive: true, force: true });
    assert.equal(fs.existsSync(path.join(moduloMarcador, 'index.js')), true);
  });

  it('usa junction no Windows e dir no Linux ao criar link para app/node_modules', () => {
    const chamadasLink = [];
    const repoDir = path.resolve('/srv/noria-repo');
    const worktreeDir = path.resolve('/tmp/wt-teste');
    const origemNodeModules = path.join(repoDir, 'app', 'node_modules');
    const destinoNodeModules = path.join(worktreeDir, 'app', 'node_modules');

    const criarFsDuble = () => ({
      existsSync: (alvo) => alvo === origemNodeModules,
      mkdirSync: () => {},
      readdirSync: () => [],
      copyFileSync: () => {},
      symlinkSync: (alvo, destino, tipo) => {
        chamadasLink.push({ alvo, destino, tipo });
      },
    });

    prepararWorktree({ repoDir, worktreeDir, fsImpl: criarFsDuble(), plataforma: 'win32' });
    prepararWorktree({ repoDir, worktreeDir, fsImpl: criarFsDuble(), plataforma: 'linux' });

    assert.deepEqual(chamadasLink, [
      { alvo: origemNodeModules, destino: destinoNodeModules, tipo: 'junction' },
      { alvo: origemNodeModules, destino: destinoNodeModules, tipo: 'dir' },
    ]);
  });

  it('é idempotente e não falha quando workflows ou node_modules não existem no repo', () => {
    const base = criarDirTemporario();
    const repoDir = path.join(base, 'repo-minimo');
    const worktreeDir = path.join(base, 'wt-minima');

    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(worktreeDir, { recursive: true });

    const r1 = prepararWorktree({ repoDir, worktreeDir });
    const r2 = prepararWorktree({ repoDir, worktreeDir });

    assert.deepEqual(r1, r2);
    assert.equal(
      r1.env.MAGIA_TEST_MODULES,
      path.join(path.resolve(repoDir), 'app', 'node_modules'),
    );
    assert.equal(fs.existsSync(path.join(worktreeDir, 'app', 'node_modules')), false);

    // Quando o link já existe, chamar de novo não lança EEXIST.
    fs.mkdirSync(path.join(repoDir, 'app', 'node_modules'), { recursive: true });
    prepararWorktree({ repoDir, worktreeDir });
    assert.doesNotThrow(() => prepararWorktree({ repoDir, worktreeDir }));
  });
});
