// Cada região `// >>> shared_<nome>` das fontes do n8n é igual ao módulo canônico em n8n/sources/shared/.
// O build reescreve as regiões a partir do módulo: uma correção feita só na cópia de um motor sumiria no workflow.
// Rodar: node --test scripts/test_shared_regions.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ENGINE_SHARED_MODULES, SALON_ROUTER_SHARED_MODULES, ROUTER_NODE_SHARED_MODULES } = require('./lib/shared_regions.cjs');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const CORE = 'n8n/sources/noria_core.js';
const SALON = 'n8n/sources/salon/salon_engine.js';
// Regiões que só o CORE tem: identidade do tenant e as que vêm dentro da região retail_v1.
const CORE_ONLY_REGIONS = ['tenant_identity', 'text_variants', 'whatsapp_jid'];

function canonical(name) {
  if (name === 'text_variants') {
    // Seção de text_utils.js, recortada como em scripts/build_noria_workflows.cjs.
    const source = read('n8n/sources/shared/text_utils.js');
    const start = '// >>> text_variants', end = '// <<< text_variants';
    return source.slice(source.indexOf(start) + start.length, source.indexOf(end)).trim();
  }
  return read('n8n/sources/shared/' + name + '.js').trimEnd();
}

function regions(code) {
  return [...code.matchAll(/^\/\/ >>> shared_(\w+)$/gm)].map(match => {
    const name = match[1];
    const from = match.index + match[0].length + 1;
    const to = code.indexOf('\n// <<< shared_' + name + '\n', from - 1);
    assert.ok(to >= from - 1, 'marcador de fim ausente: shared_' + name);
    return { name, body: code.slice(from, to) };
  });
}

function projectedSources(dir) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const relative = dir + '/' + entry.name;
    if (entry.isDirectory()) return relative.endsWith('/shared') ? [] : projectedSources(relative);
    return entry.name.endsWith('.js') ? [relative] : [];
  });
}

test('cada região compartilhada é igual ao módulo canônico', () => {
  const files = [...projectedSources('n8n/sources'), ...projectedSources('n8n/code')];
  let checked = 0;
  for (const file of files) {
    for (const region of regions(read(file))) {
      assert.equal(region.body, canonical(region.name),
        `${file}: região shared_${region.name} diferente de n8n/sources/shared/${region.name}.js. Corrija o módulo e copie o mesmo texto para as regiões.`);
      checked++;
    }
  }
  assert.ok(checked >= ENGINE_SHARED_MODULES.length * 2, 'nenhuma região encontrada');
});

const names = file => regions(read(file)).map(region => region.name).sort();

test('cada módulo dos nós do roteador está nas fontes que o usam, sem outra cópia', () => {
  const files = [...projectedSources('n8n/sources'), ...projectedSources('n8n/code')];
  // Os motores (e o motor gerado) têm a própria lista, conferida abaixo.
  const engines = [CORE, SALON, 'n8n/code/whatsapp_conversation_core.generated.js'];
  for (const [name, consumers] of Object.entries(ROUTER_NODE_SHARED_MODULES)) {
    const outside = files.filter(file => names(file).includes(name) && !(ENGINE_SHARED_MODULES.includes(name) && engines.includes(file)));
    assert.deepEqual(outside.sort(), [...consumers].sort(), name);
    // Uma função do módulo declarada fora da região é cópia: some do build e envelhece.
    const declared = [...canonical(name).matchAll(/^(?:async )?function (\w+)/gm)].map(match => match[1]);
    for (const file of consumers) for (const fn of declared) {
      assert.equal(read(file).split('function ' + fn + '(').length, 2, `${file}: ${fn} declarada mais de uma vez`);
    }
  }
  assert.ok(names('n8n/code/command_router.js').includes('flyers'));
});

test('os dois motores projetam os mesmos módulos compartilhados', () => {
  assert.deepEqual(names(SALON), [...ENGINE_SHARED_MODULES, ...SALON_ROUTER_SHARED_MODULES].sort());
  assert.deepEqual(names(CORE), [...ENGINE_SHARED_MODULES, ...CORE_ONLY_REGIONS].sort());
  const routerNodeModules = Object.keys(ROUTER_NODE_SHARED_MODULES);
  const all = [...ENGINE_SHARED_MODULES, ...SALON_ROUTER_SHARED_MODULES, ...routerNodeModules, ...CORE_ONLY_REGIONS];
  for (const name of [...ENGINE_SHARED_MODULES, ...SALON_ROUTER_SHARED_MODULES, ...routerNodeModules]) {
    assert.ok(fs.existsSync(path.join(root, 'n8n/sources/shared', name + '.js')), 'módulo ausente: ' + name);
    for (const other of all) {
      if (other !== name) assert.ok(!other.startsWith(name), `shared_${name} é prefixo de shared_${other}`);
    }
  }
});
