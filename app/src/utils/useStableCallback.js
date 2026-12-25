import { useCallback, useRef } from 'react';

// Função com a mesma identidade em todos os renders, que sempre executa a versão mais recente. Serve para componentes
// com memo: sem isso, um callback recriado a cada render redesenha todos os itens da lista.
// Só para eventos e efeitos: não chame o resultado durante o render.
export function useStableCallback(callback) {
  const latest = useRef(callback);
  latest.current = callback;
  return useCallback((...args) => latest.current(...args), []);
}
