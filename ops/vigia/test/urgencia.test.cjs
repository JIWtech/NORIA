'use strict';

// O investigador classifica a urgência (baixa, média, alta) e a mensagem do caso mostra isso na primeira linha.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { validarRelatorio, aceitarRelatorio, formatarMensagem } = require('../lib/relatorio.cjs');

function relatorio(sobrepor = {}) {
  return {
    tenant: 'arte_bronze', sintoma: 'clientes ficaram sem resposta', causa: 'limite interno do Gemini',
    detalhe_tecnico: 'x', contexto: 'y', tipo: 'sem_acao', correcao_resumo: null, pergunta: null,
    arquivos: [], testes: '', gemini_real: 'nao_rodado', workflows: [], branch: null, precisa_humano: false,
    urgencia: 'alta', ...sobrepor,
  };
}

const GRUPO = { tenant: 'arte_bronze', ocorrencias: 2, ultimo: new Date('2026-12-18T16:00:00.000Z') };

test('urgencia aceita baixa, media e alta e recusa outro valor', () => {
  for (const urgencia of ['baixa', 'media', 'alta']) assert.equal(validarRelatorio(relatorio({ urgencia })).ok, true);
  const ruim = validarRelatorio(relatorio({ urgencia: 'critica' }));
  assert.equal(ruim.ok, false);
  assert.ok(ruim.erros.includes('campo invalido: urgencia'));
});

test('relatório sem urgência é aceito como média, porque a análise já foi paga', () => {
  const semUrgencia = relatorio();
  delete semUrgencia.urgencia;
  const { ok, valor } = aceitarRelatorio(semUrgencia);
  assert.equal(ok, true);
  assert.equal(valor.urgencia, 'media');
});

test('a primeira linha da mensagem mostra a urgência com a cor', () => {
  const casos = { alta: '🔴', media: '🟡', baixa: '🟢' };
  const nomes = { alta: 'alta', media: 'média', baixa: 'baixa' };
  for (const [urgencia, cor] of Object.entries(casos)) {
    const texto = formatarMensagem({
      grupo: GRUPO, relatorio: relatorio({ urgencia }), nomes: { arte_bronze: 'Arte Bronze' },
      agora: new Date('2026-12-18T17:00:00.000Z'),
    });
    const primeira = texto.split('\n')[0];
    assert.ok(primeira.startsWith(`${cor} *Arte Bronze*`), primeira);
    assert.match(primeira, new RegExp(`urgência ${nomes[urgencia]}`));
  }
});

test('esquema e instruções do investigador pedem a urgência', () => {
  const esquema = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'investigador', 'relatorio.schema.json'), 'utf8'));
  assert.ok(esquema.required.includes('urgencia'));
  assert.deepEqual(esquema.properties.urgencia.enum, ['baixa', 'media', 'alta']);
  const instrucoes = fs.readFileSync(path.join(__dirname, '..', 'investigador', 'instrucoes.md'), 'utf8');
  assert.match(instrucoes, /`urgencia`/);
});
