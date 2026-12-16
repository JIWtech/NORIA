'use strict';
// Avisos da rodada R2-B: produção alterada, publicação interrompida, sem marcas e branch divergente.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { formatarAviso } = require('../lib/relatorio.cjs');
const estadoMod = require('../lib/estado.cjs');
const { recuperarPublicacoesInterrompidas } = require('../publicador.cjs');

const PUBLICADO = {
  codigo: 'F7K2',
  tenant: 'nb_bronze',
  publicado: true,
  antes: 'wf-core:v10',
  depois: 'wf-core:v11',
  workflows: ['wf-core'],
  rollback: 'Reativar versão anterior no n8n (wf-core:v10)',
  desatualizadas: [{ codigo: 'Q9ZT' }],
};

// As versões e o passo de volta ficam no log do publicador; o grupo só precisa saber se mudou e o que fazer.
test('falha depois de publicar diz que está no ar, que dá para voltar atrás e quem ficou desatualizada', () => {
  const texto = formatarAviso('falha_publicacao', { ...PUBLICADO, etapa: 'push', detalhe: 'remote rejected' });
  assert.match(texto, /Publiquei a correção F7K2/);
  assert.match(texto, /não consegui guardar a mudança no GitHub/);
  assert.match(texto, /A versão anterior está guardada/);
  assert.match(texto, /Q9ZT/);
  assert.doesNotMatch(texto, /wf-core|rejected/);
});

test('falha antes de publicar diz que nada mudou', () => {
  const texto = formatarAviso('falha_publicacao', { codigo: 'F7K2', etapa: 'check', publicado: false });
  assert.match(texto, /Não publiquei[\s\S]*Nada mudou pros clientes/);
});

test('conflito_dev diz que está no ar, o que juntar à mão e quem ficou desatualizada', () => {
  const texto = formatarAviso('conflito_dev', { ...PUBLICADO, branch: 'vigia/20261211-1405-1' });
  assert.match(texto, /já está no ar/);
  assert.match(texto, /juntar à mão antes da próxima publicação \(a minha versão se chama vigia\/20261211-1405-1\)/);
  assert.match(texto, /Q9ZT/);
});

test('sem_marcas e branch_divergente têm aviso próprio', () => {
  assert.match(formatarAviso('sem_marcas', {}), /não sei qual versão de cada IA está no ar/);
  const texto = formatarAviso('branch_divergente', { tenant: 'nb_bronze', esperado: 'vigia/20261211-1405-1', recebido: 'dev' });
  assert.match(texto, /Nb Bronze, a mudança saiu do lugar combinado\. Descartei por segurança/);
});

test('recuperarPublicacoesInterrompidas libera a correção presa em aprovada e avisa o grupo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noria-recuperar-'));
  const estadoArquivo = path.join(dir, 'estado.json');
  const agora = new Date('2026-12-11T18:00:00.000Z');
  await estadoMod.atualizarEstado(estadoArquivo, (estado) => {
    const correcao = estadoMod.criarCorrecao(estado, {
      tenant: 'nb_bronze', assinatura: 'a1', branch: 'vigia/x', base: 'abc', commit: 'c'.repeat(40), workflows: ['wf-core'], agora,
    });
    estadoMod.decidirCorrecao(estado, { codigo: correcao.codigo, acao: 'publicar', agora });
  });

  const mensagens = [];
  const liberadas = await recuperarPublicacoesInterrompidas({
    estadoArquivo,
    grupoJid: 'grupo@g.us',
    whatsapp: { enviarTexto: async (jid, texto) => { mensagens.push({ jid, texto }); } },
    agora: () => agora,
  });

  assert.equal(liberadas.length, 1);
  assert.equal(mensagens.length, 1);
  assert.match(mensagens[0].texto, /reiniciada bem no meio de uma publicação/);
  assert.ok(mensagens[0].texto.includes(liberadas[0]));
  const estado = estadoMod.carregarEstado(estadoArquivo);
  const correcao = estado.correcoes[0];
  assert.equal(correcao.status, 'falhou');
  assert.equal(correcao.etapaFalha, 'interrompida');
  // Sem nada aprovado, a próxima rodada de recuperação não faz nada.
  assert.deepEqual(await recuperarPublicacoesInterrompidas({
    estadoArquivo, grupoJid: 'grupo@g.us', whatsapp: { enviarTexto: async () => { throw new Error('não devia avisar'); } },
  }), []);
});
