'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '..');

// Com contexto na raiz e Dockerfile em ops/vigia/, o BuildKit só aplica o arquivo
// "<Dockerfile>.dockerignore" ao lado dele; um ".dockerignore" nesta pasta seria ignorado.
test('o arquivo de exclusão do build tem o nome que o BuildKit lê e barra segredos', () => {
  assert.equal(fs.existsSync(path.join(DIR, '.dockerignore')), false, 'use Dockerfile.dockerignore');
  const regras = fs.readFileSync(path.join(DIR, 'Dockerfile.dockerignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  for (const padrao of ['.env', '.env.*', '**/.env', '**/.env.*', '.git']) {
    assert.ok(regras.includes(padrao), `faltou excluir ${padrao}`);
  }
});

test('o Dockerfile não carrega segredos nem roda como root', () => {
  const dockerfile = fs.readFileSync(path.join(DIR, 'Dockerfile'), 'utf8');
  assert.doesNotMatch(dockerfile, /(OAUTH_TOKEN|API_KEY|SERVICE_ROLE|WEBHOOK_TOKEN)\s*=/);
  assert.match(dockerfile, /^USER\s+(?!root)\S+/m);
});
