// Regressão dos contratos afetados pela publicação CORE/EXT, sem Gemini pago ou envio WhatsApp.
// A lista de testes fica em scripts/lib/release_tests.cjs, com as exceções e os motivos.
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { releaseFiles, needsExports } = require('./lib/release_tests.cjs');

// --sem-exports: só para a verificação no GitHub, onde os workflows exportados não existem. Não vale para publicar.
const withExports = !process.argv.includes('--sem-exports');
if (!withExports) console.log(`SEM EXPORTS: ${needsExports.size} arquivos de teste não rodam aqui; antes de publicar, rode sem a opção.`);

// Os testes com PGlite levam cerca de 15 s cada; o paralelismo acompanha a máquina.
const concurrency = Math.max(3, Math.floor(os.availableParallelism() / 2));
const result = spawnSync(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...releaseFiles({ exports: withExports })], {
  cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 300000, maxBuffer: 16e6,
  env: { ...process.env, MAGIA_TEST_MODULES: process.env.MAGIA_TEST_MODULES || path.resolve(__dirname, '../app/node_modules') },
});
const output = (result.stdout || '') + (result.stderr || '');
console.log(output.split('\n').filter(line => /^(?:ℹ |# )(?:tests|pass|fail|cancelled|skipped|todo|duration_ms)|^✖ /.test(line)).join('\n'));
if (result.signal) console.error('RELEASE_TEST_SIGNAL:' + result.signal);
if (result.error) console.error(result.error.code || 'RELEASE_TEST_ERROR');
process.exitCode = result.status === 0 && !result.error && !result.signal ? 0 : 1;
