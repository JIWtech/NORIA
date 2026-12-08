# Sem duplicação: corrija onde está

Vale para qualquer IA ou pessoa que altere este repositório. Cada comportamento mora em um lugar só. Para corrigir ou melhorar, altere esse lugar. Não crie uma cópia ao lado.

## Exemplo

Existe `marcar_horario` e ela tem um bug.

- **Errado:** criar `marcar_horario_v2` (ou `marcarHorarioNovo`, `marcar_horario_fixed`) e deixar a antiga "por segurança". A próxima IA encontra as duas, não sabe qual vale e corrige a errada.
- **Certo:** corrigir `marcar_horario`, ajustar todos os chamadores no mesmo commit e provar com um teste que falhava antes.

## Antes de criar qualquer função, arquivo, tabela, RPC ou configuração

1. Procure se já existe. Use `git grep` pelo nome e pelo conceito, com sinônimos em português e em inglês (por exemplo `marcar_horario`, `agendar`, `reservation`, `appointment`, `booking`).
2. Leia o README da pasta e o [índice](../../docs/INDEX.md). O motor de salão, por exemplo, está descrito em [`n8n/sources/salon/README.md`](../../n8n/sources/salon/README.md).
3. Se existir algo parecido, estenda ou corrija o que existe. Só crie algo novo quando não houver nada que faça o mesmo papel, e diga no commit por que não reaproveitou.

## O que não fazer

- Nomes com `_v2`, `_v3`, `_new`, `_novo`, `_old`, `_antigo`, `_fixed`, `_final`, `_copy` ou um `2` no fim.
- Copiar uma função inteira para mudar uma linha.
- Deixar a versão antiga sem uso "por segurança". O histórico do git é a cópia de segurança.
- Comentar código antigo em vez de apagar.
- Guardar arquivos de backup no git (`*_backup.js`, `*.bak`, pastas `old/`). Backups de produção ficam em `.local/`, fora do git.
- Uma regra de negócio repetida em dois lugares, por exemplo no prompt e na EXT, ou em duas EXTs.
- Um motor ou EXT copiado para atender um tenant novo. Use perfil ou configuração, como a Arte Bronze fez com o perfil `arte_bronze` do motor de salão.

## Ao corrigir

- Altere a função existente. Se a assinatura mudar, atualize todos os usos no mesmo commit. Confira com `git grep`.
- Apague o que ficar sem uso: funções, parâmetros, flags, arquivos e testes do comportamento removido.
- Para trocar um comportamento, troque e teste. Uma flag que deixa os dois caminhos vivos só se justifica numa transição com data para acabar, e o commit registra essa data.

## Quando uma versão é legítima

Há versões que precisam existir. Nesses casos o número faz parte do contrato, não é um atalho para não corrigir o original:

- **Contratos gravados ou trocados entre sistemas:** `noria_turn_pipeline_v1`, `noria_default_contact_check_v1`, `services_booking_v2`. Dados antigos e workflows publicados dependem do nome.
- **Prompts e propostas de tenant em SQL:** por exemplo `29_proposta_prompt_v21_...sql`. Cada arquivo registra o que foi aplicado em produção e tem o seu rollback.
- **Migrações do Supabase.**
- **Workflow mantido para reversão,** como a EXT V1 da NB Bronze. O nome deixa isso claro, por exemplo "(ANTIGA)".

Ao criar uma versão nova de contrato, registre no código ou no documento por que a anterior não podia mudar e quando ela pode ser removida.

## Duplicação conhecida: `noria_core.js` × `salon_engine.js`

O motor de salão nasceu como cópia do motor compartilhado (decisão de 12/11/2026). Em 08/12/2026, 142 das 163 funções de `n8n/sources/salon/salon_engine.js` tinham o mesmo nome em `n8n/sources/noria_core.js`.

- Ao corrigir uma função que existe nos dois, procure a mesma no outro. Corrija as duas no mesmo commit, ou registre no commit por que a correção vale só para um.
- Código que precisa ser idêntico nos dois vai para `n8n/sources/shared/`, onde o build projeta as regiões marcadas (`// >>> shared_<nome>`) nos dois motores. Prefira mover para lá a manter duas cópias à mão.
- Não crie uma terceira cópia de nenhum dos dois.

## Antes do commit

- [ ] `git grep` pelo nome antigo e pelo novo: nenhum uso ficou para trás e nada ficou duplicado.
- [ ] Nenhum arquivo ou símbolo novo com sufixo de versão fora dos casos legítimos acima.
- [ ] O que ficou sem uso foi apagado.
- [ ] O teste da correção falhava antes e passa depois, e os testes de regressão relacionados passam.
