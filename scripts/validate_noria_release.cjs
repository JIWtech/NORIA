// Regressão dos contratos afetados pela publicação CORE/EXT, sem Gemini pago ou envio WhatsApp.
// A lista de testes fica em scripts/lib/release_tests.cjs, com as exceções e os motivos.
const { spawnSync } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');
const { releaseFiles, needsExports } = require('./lib/release_tests.cjs');

// --sem-exports: só para a verificação no GitHub, onde os workflows exportados não existem. Não vale para publicar.
const withExports = !process.argv.includes('--sem-exports');
if (!withExports) console.log(`SEM EXPORTS: ${needsExports.size} arquivos de teste não rodam aqui; antes de publicar, rode sem a opção.`);

// --parte=1/4: roda uma fatia da lista. O GitHub é mais lento e a lista inteira passava do limite de 5 minutos.
// Também não vale para publicar: a publicação chama sem opções e roda tudo.
const partArg = process.argv.find(arg => arg.startsWith('--parte='));
const [, part, parts] = (partArg ? /^--parte=(\d+)\/(\d+)$/.exec(partArg) || [] : [null, 1, 1]).map(Number);
if (!(part >= 1 && part <= parts)) throw new Error('RELEASE_PART_INVALID: use --parte=1/4');
const files = releaseFiles({ exports: withExports }).filter((_, index) => index % parts === part - 1);
if (partArg) console.log(`PARTE ${part}/${parts}: ${files.length} arquivos de teste.`);

// Os testes com PGlite levam cerca de 15 s cada; o paralelismo acompanha a máquina.
const concurrency = Math.max(3, Math.floor(os.availableParallelism() / 2));
const result = spawnSync(process.execPath, ['--test', `--test-concurrency=${concurrency}`, ...files], {
  cwd: path.resolve(__dirname, '..'), encoding: 'utf8', timeout: 300000, maxBuffer: 16e6,
  env: { ...process.env, MAGIA_TEST_MODULES: process.env.MAGIA_TEST_MODULES || path.resolve(__dirname, '../app/node_modules') },
});
const output = (result.stdout || '') + (result.stderr || '');
console.log(output.split('\n').filter(line => /^(?:ℹ |# )(?:tests|pass|fail|cancelled|skipped|todo|duration_ms)|^✖ /.test(line)).join('\n'));
if (result.signal) console.error('RELEASE_TEST_SIGNAL:' + result.signal);
if (result.error) console.error(result.error.code || 'RELEASE_TEST_ERROR');
process.exitCode = result.status === 0 && !result.error && !result.signal ? 0 : 1;
