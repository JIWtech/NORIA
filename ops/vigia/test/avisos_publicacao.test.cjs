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

test('falha_publicacao depois do apply diz que produção mudou, com versões, rollback e desatualizadas', () => {
  const texto = formatarAviso('falha_publicacao', { ...PUBLICADO, etapa: 'push', detalhe: 'remote rejected' });
  assert.match(texto, /etapa push/);
  assert.match(texto, /Produção JÁ FOI ALTERADA/);
  assert.match(texto, /wf-core:v10 → wf-core:v11/);
  assert.match(texto, /Rollback: Reativar/);
  assert.match(texto, /Q9ZT/);
});

test('falha_publicacao antes do apply não fala em produção alterada', () => {
  const texto = formatarAviso('falha_publicacao', { codigo: 'F7K2', etapa: 'check', publicado: false });
  assert.doesNotMatch(texto, /Produção/);
});

test('conflito_dev mostra versões, rollback e desatualizadas', () => {
  const texto = formatarAviso('conflito_dev', { ...PUBLICADO, branch: 'vigia/20261211-1405-1' });
  assert.match(texto, /conflito ao integrar no dev/);
  assert.match(texto, /wf-core:v10 → wf-core:v11/);
  assert.match(texto, /Rollback:/);
  assert.match(texto, /Q9ZT/);
});

test('sem_marcas e branch_divergente têm aviso próprio', () => {
  assert.match(formatarAviso('sem_marcas', {}), /marca no-ar/);
  const texto = formatarAviso('branch_divergente', { tenant: 'nb_bronze', esperado: 'vigia/20261211-1405-1', recebido: 'dev' });
  assert.match(texto, /esperado vigia\/20261211-1405-1, recebido dev/);
  assert.match(texto, /Nenhuma correção foi criada/);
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
  assert.match(mensagens[0].texto, /interrompida/);
  assert.match(mensagens[0].texto, /wf-core/);
  const estado = estadoMod.carregarEstado(estadoArquivo);
  const correcao = estado.correcoes[0];
  assert.equal(correcao.status, 'falhou');
  assert.equal(correcao.etapaFalha, 'interrompida');
  // Sem nada aprovado, a próxima rodada de recuperação não faz nada.
  assert.deepEqual(await recuperarPublicacoesInterrompidas({
    estadoArquivo, grupoJid: 'grupo@g.us', whatsapp: { enviarTexto: async () => { throw new Error('não devia avisar'); } },
  }), []);
});
