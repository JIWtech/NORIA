import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../../src/features/conversations/components/Conversations.jsx', import.meta.url), 'utf8');

// Executa as linhas reais do componente com um useState simulado: cada chamada de `render` é uma renderização.
function draftHarness() {
  const block = source.match(/const \[drafts, setDrafts\] = useState\(\{\}\);[\s\S]*?const setDraft = .*;/)?.[0];
  assert.ok(block, 'o rascunho é guardado por conversa');
  let state = {};
  const useState = () => [state, (update) => { state = update(state); }];
  return (selectedId) => new Function('useState', 'selectedId', `${block}\nreturn { draft, setDraft };`)(useState, selectedId);
}

test('texto digitado para uma pessoa não aparece na conversa de outra e volta ao reabrir a primeira', () => {
  const render = draftHarness();
  render('conv-a').setDraft('Oi Ana, seu horário é às 15h');
  assert.equal(render('conv-b').draft, '');
  render('conv-b').setDraft('Oi Bia');
  assert.equal(render('conv-a').draft, 'Oi Ana, seu horário é às 15h');
});

test('envio que termina depois da troca limpa só a conversa de onde saiu', () => {
  const render = draftHarness();
  const enviando = render('conv-a');
  enviando.setDraft('Mensagem para Ana');
  render('conv-b').setDraft('Texto novo para Bia');
  enviando.setDraft('');
  assert.equal(render('conv-a').draft, '');
  assert.equal(render('conv-b').draft, 'Texto novo para Bia');
});
