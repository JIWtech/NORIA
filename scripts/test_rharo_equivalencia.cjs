'use strict';
// Verifica a equivalência dos exports gerados do Salon e do Rharo após o build e imprime os diffs esperados.
// Uso: NORIA_REF_DIR=<pasta> node scripts/test_rharo_equivalencia.cjs
// A pasta de referência fica fora do repositório (código publicado no n8n, baixado só com leitura):
// rharo_publicado_motor.js, salon_build_atual.json e roteador_publicado_seletor.txt. Sem ela, o teste é pulado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const refDir = process.env.NORIA_REF_DIR || '';
if (!refDir || !fs.existsSync(refDir)) {
  test('equivalência pós-build (sem NORIA_REF_DIR: pulado)', { skip: 'defina NORIA_REF_DIR com as referências baixadas do n8n' }, () => {});
  return;
}

const readLf = filePath => fs.readFileSync(filePath, 'utf8').replace(/\r\n/g, '\n');

function readNodeCode(workflowPath) {
  const wf = JSON.parse(fs.readFileSync(workflowPath, 'utf8'));
  const node = wf.nodes.find(n => n.name === 'CORE | Motor conversacional');
  assert.ok(node?.parameters?.jsCode, 'Nó CORE | Motor conversacional ausente em ' + workflowPath);
  return node.parameters.jsCode.replace(/\r\n/g, '\n');
}

// Myers O(ND) para diff linha a linha sem dependências externas.
function diffLines(aText, bText) {
  const a = aText.split('\n');
  const b = bText.split('\n');
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const v = new Map([[1, 0]]);
  const trace = [];
  for (let d = 0; d <= max; d += 1) {
    trace.push(new Map(v));
    for (let k = -d; k <= d; k += 2) {
      let x = (k === -d || (k !== d && (v.get(k - 1) ?? -Infinity) < (v.get(k + 1) ?? -Infinity)))
        ? (v.get(k + 1) ?? 0)
        : ((v.get(k - 1) ?? 0) + 1);
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v.set(k, x);
      if (x >= n && y >= m) {
        const edits = [];
        let cx = n;
        let cy = m;
        for (let step = d; step > 0; step -= 1) {
          const prev = trace[step];
          const ck = cx - cy;
          const prevK = (ck === -step || (ck !== step && (prev.get(ck - 1) ?? -Infinity) < (prev.get(ck + 1) ?? -Infinity)))
            ? ck + 1 : ck - 1;
          const prevX = prev.get(prevK) ?? 0;
          const prevY = prevX - prevK;
          while (cx > prevX && cy > prevY) {
            cx -= 1; cy -= 1;
            edits.push({ type: ' ', line: a[cx], aIdx: cx + 1, bIdx: cy + 1 });
          }
          if (cx > prevX) {
            cx -= 1;
            edits.push({ type: '-', line: a[cx], aIdx: cx + 1, bIdx: cy + 1 });
          } else if (cy > prevY) {
            cy -= 1;
            edits.push({ type: '+', line: b[cy], aIdx: cx + 1, bIdx: cy + 1 });
          }
        }
        while (cx > 0 && cy > 0) {
          cx -= 1; cy -= 1;
          edits.push({ type: ' ', line: a[cx], aIdx: cx + 1, bIdx: cy + 1 });
        }
        return edits.reverse();
      }
    }
  }
  throw new Error('DIFF_FAILED');
}

function formatHunks(edits, context = 2) {
  const changedIndices = edits.map((e, i) => (e.type !== ' ' ? i : -1)).filter(i => i >= 0);
  if (!changedIndices.length) return [];
  const groups = [];
  let start = Math.max(0, changedIndices[0] - context);
  let end = Math.min(edits.length - 1, changedIndices[0] + context);
  for (const idx of changedIndices.slice(1)) {
    if (idx - context <= end + 1) {
      end = Math.min(edits.length - 1, idx + context);
    } else {
      groups.push([start, end]);
      start = Math.max(0, idx - context);
      end = Math.min(edits.length - 1, idx + context);
    }
  }
  groups.push([start, end]);
  return groups.map(([s, e]) => {
    const slice = edits.slice(s, e + 1);
    const aStart = slice[0].aIdx;
    const bStart = slice[0].bIdx;
    const aCount = slice.filter(x => x.type !== '+').length;
    const bCount = slice.filter(x => x.type !== '-').length;
    return `@@ -${aStart},${aCount} +${bStart},${bCount} @@\n` + slice.map(x => x.type + x.line).join('\n');
  });
}

const isProfileMechanismLine = (line, index, edits) =>
  /SALON_TENANT_PROFILE|TENANT_ENGINE_PROFILE_INVALID|createSalonHelpers\(|createSalonHelpers é serializada|!profile \|\| typeof profile !== 'object'|typeof profile\[key\]|profile\.tenant_id|profile\.tenant_slug|profile\.instance|profile\.label|const tenant =|input\.tenant_id !== tenant|query\.get\('tenant_slug'\) ===|'REGRA DO |const salonHelpers = createSalonHelpers\(|leasePrefix|extra_lease_prefix|ic_salon_extra:|rharo_extra:|tenant_budget_context_missing|\['tenant_id', 'tenant_slug', 'instance', 'label', 'extra_lease_prefix'\]|!budget\?\.tenant_id \|\| !Number\.isFinite\(budget\.daily_limit\) \|\| !modelName/.test(line)
  || (line === '  }' && index > 0 && /TENANT_ENGINE_PROFILE_INVALID/.test(edits[index - 1].line));

const isReviewerDeadlineLine = line =>
  /JUDGE_TIMEOUT_MS|judgeDeadline|const remaining =|timeout: Math\.max\(1000|Prazo das revisões deste turno|passava dos 25 s|Cada revisão espera até 55 s|fila \(magia_claim_turn\)|O revisor \(Flash\) pensa antes de responder|timeout: Math\.max\(timeout, 25000\)/.test(line);

const isBuildMetadataLine = line =>
  /^\s*(?:revision|built_at|core_sha256):\s*'[^']*',\s*$/.test(line);

test('equivalência pós-build: roteador, Salon vs salon_build_atual.json e Rharo vs rharo_publicado_motor.js', () => {
  const routerPath = path.join(root, 'n8n/workflows/NORIA-CORE-Roteador-WhatsApp-Comandos-e-Follow-ups--3N5oN6sxtir9lFrA.json');
  const salonPath = path.join(root, 'n8n/workflows/NORIA-EXT-IC-Salon-Atendimento-e-Agendamentos--yxdKP0PeskDMUFSo.json');
  const rharoPath = path.join(root, 'n8n/workflows/NORIA-EXT-Rharo-Atendimento-e-Agendamentos--dH6kDxJtiAIKjK0r.json');

  const refSelector = readLf(path.join(refDir, 'roteador_publicado_seletor.txt')).trim();
  const refSalonBuild = readNodeCode(path.join(refDir, 'salon_build_atual.json'));
  const refRharoMotor = readLf(path.join(refDir, 'rharo_publicado_motor.js'));

  const routerWf = JSON.parse(fs.readFileSync(routerPath, 'utf8'));
  const routerSelector = routerWf.nodes.find(n => n.name === 'CORE | Motor conversacional único')?.parameters?.workflowId?.value;
  assert.equal(routerSelector, refSelector, 'O seletor do roteador gerado difere de roteador_publicado_seletor.txt');

  const salonCode = readNodeCode(salonPath);
  const salonEdits = diffLines(refSalonBuild, salonCode);
  const salonHunks = formatHunks(salonEdits);
  const salonUnexpected = salonEdits.filter((e, idx) => e.type !== ' ' && !isProfileMechanismLine(e.line, idx, salonEdits));
  console.log('\n=== DIFF SALON (salon_build_atual.json -> gerado) ===\n' + (salonHunks.join('\n') || '(sem diferenças)'));
  assert.deepEqual(salonUnexpected, [], 'Diferença inesperada no Salon fora do mecanismo de perfil: ' + JSON.stringify(salonUnexpected));

  const rharoCode = readNodeCode(rharoPath);
  const rharoEdits = diffLines(refRharoMotor, rharoCode);
  const rharoHunks = formatHunks(rharoEdits);
  const rharoUnexpected = rharoEdits.filter((e, idx) => e.type !== ' '
    && !isProfileMechanismLine(e.line, idx, rharoEdits) && !isReviewerDeadlineLine(e.line) && !isBuildMetadataLine(e.line));
  console.log('\n=== DIFF RHARO (rharo_publicado_motor.js -> gerado) ===\n' + (rharoHunks.join('\n') || '(sem diferenças)'));
  assert.deepEqual(rharoUnexpected, [], 'Diferença inesperada no Rharo: ' + JSON.stringify(rharoUnexpected));
});
