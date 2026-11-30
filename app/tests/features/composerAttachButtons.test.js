// 30/11/2026: o envio de anexos foi publicado (painel + roteador + política de upload), mas o clipe e o
// microfone continuavam desativados com "em breve" (commit 890af06, de quando o envio não existia).
// O operador via o botão bloqueado em produção. Estes botões precisam ficar ativos e ligados às ações.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const composerPath = path.join(here, '../../src/features/conversations/components/ConversationComposer.jsx');

function loadComposer() {
  const esbuild = createRequire(import.meta.url)('esbuild');
  const compiled = esbuild.transformSync(fs.readFileSync(composerPath, 'utf8'), { loader: 'jsx', format: 'cjs' });
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compiled.code)(createRequire(composerPath), mod, mod.exports);
  return mod.exports.ConversationComposer;
}

function find(node, predicate) {
  if (!node) return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = find(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (predicate(node)) return node;
  return node.props?.children ? find(node.props.children, predicate) : null;
}

test('clipe de anexo fica ativo, sem "em breve", e abre o menu de anexos', () => {
  const ConversationComposer = loadComposer();
  let toggled = null;
  const vnode = ConversationComposer({ draft: '', setShowAttachMenu: (fn) => { toggled = fn(false); } });
  const clip = find(vnode, (n) => String(n.props?.['aria-label'] || '').startsWith('Anexar arquivo'));
  assert.ok(clip, 'botão de anexar deve existir');
  assert.notEqual(clip.props.disabled, true, 'botão de anexar não pode estar desativado');
  assert.doesNotMatch(String(clip.props.title || ''), /em breve/i);
  clip.props.onClick();
  assert.equal(toggled, true, 'clicar no clipe deve abrir o menu de anexos');
});

test('microfone fica ativo, sem "em breve", e inicia a gravação', () => {
  const ConversationComposer = loadComposer();
  let started = false;
  const vnode = ConversationComposer({ draft: '', startAudioRecording: () => { started = true; } });
  const mic = find(vnode, (n) => String(n.props?.className || '').includes('mic-btn'));
  assert.ok(mic, 'botão de microfone deve existir');
  assert.notEqual(mic.props.disabled, true, 'microfone não pode estar desativado');
  assert.doesNotMatch(String(mic.props.title || ''), /em breve/i);
  mic.props.onClick();
  assert.equal(started, true, 'clicar no microfone deve iniciar a gravação');
});
