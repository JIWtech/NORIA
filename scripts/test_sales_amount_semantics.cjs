const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Extract normalizeText and salesAmount from noria_core.js
const coreSource = fs.readFileSync(path.join(__dirname, '..', 'n8n', 'sources', 'noria_core.js'), 'utf8');
const normMatch = coreSource.match(/function normalizeText\(value\)\s*\{[\s\S]*?\n\}/);
if (!normMatch) throw new Error('Failed to extract normalizeText from noria_core.js');
const coreMatch = coreSource.match(/function salesAmount\(text\)\s*\{[\s\S]*?\n\}/);
if (!coreMatch) throw new Error('Failed to extract salesAmount from noria_core.js');
const salesAmount = new Function(`${normMatch[0]}; ${coreMatch[0]}; return salesAmount;`)();

test('Mandatory semantic distinction for sales amount parsing', () => {
  const cases = [
    {
      phrase: 'Tem como dar R$ 10 mil de entrada?',
      category: 'pergunta de viabilidade',
      expectedAmount: null,
    },
    {
      phrase: 'Se eu der 15 mil, quanto fica?',
      category: 'hipótese',
      expectedAmount: null,
    },
    {
      phrase: 'Posso dar 5 mil?',
      category: 'pergunta com permissão/possibilidade',
      expectedAmount: null,
    },
    {
      phrase: 'Vou dar R$ 10 mil de entrada.',
      category: 'proposta afirmativa',
      expectedAmount: 1000000,
    },
    {
      phrase: 'Dá para financiar sem entrada?',
      category: 'pergunta sobre financiamento sem entrada',
      expectedAmount: null,
    },
    {
      phrase: 'Preferencialmente sem entrada.',
      category: 'preferência com evidência',
      expectedAmount: 0,
    },
    {
      phrase: 'Se não der sem entrada, posso dar R$ 5 mil.',
      category: 'alternativa condicional',
      expectedAmount: 500000,
    },
    {
      phrase: 'Não consigo dar entrada agora.',
      category: 'restrição sem entrada',
      expectedAmount: 0,
    },
    {
      phrase: 'Sem entrada por favor.',
      category: 'preferência sem entrada',
      expectedAmount: 0,
    },
    {
      phrase: 'Consigo dar 20 mil de entrada?',
      category: 'pergunta direta sobre viabilidade',
      expectedAmount: null,
    },
    {
      phrase: 'Quero dar 25000 de entrada',
      category: 'proposta afirmativa',
      expectedAmount: 2500000,
    },
  ];

  for (const c of cases) {
    const coreResult = salesAmount(c.phrase);

    assert.equal(
      coreResult,
      c.expectedAmount,
      `[CORE salesAmount] Falha em "${c.phrase}" (${c.category}): esperado ${c.expectedAmount}, obteve ${coreResult}`
    );
  }
});
