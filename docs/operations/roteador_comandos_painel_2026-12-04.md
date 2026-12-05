# Roteador: comandos do painel (WhatsApp e Kanban) e card de horário — 04/12/2026

## O que estava quebrado

- **Card de conexão do WhatsApp (Configurações).** Mostrava "Não foi possível consultar o WhatsApp". O painel foi ao ar em 03/12 com os comandos `whatsapp_connection_status`, `whatsapp_connect_qr` e `whatsapp_disconnect`. O nó "Executar Comando1" do roteador `3N5oN6sxtir9lFrA` não tinha esses comandos e respondia `command nao suportado`. O gerador só projeta no nó trechos escolhidos de `n8n/code/command_router.js`, e esses comandos não estavam entre eles.
- **Botão "Organizar com IA" do Kanban.** Falhava pelo mesmo motivo desde 01/10 (`e9d5864`). Os comandos afetados eram `suggest_kanban_flow_order` e `apply_kanban_flow_order`.
- **Card "Horário de Atendimento".** Nos tenants com horário por dia (`business_hours.schedule`: `ic_salon` e `rharo`), mostrava `22_textos_recibo_confirmacao`, que é o valor do campo auxiliar `holidays_added_by`.

## Correções

| Commit | O que muda |
| --- | --- |
| `43faf6f` | O gerador projeta no nó os comandos de conexão do WhatsApp. `scripts/test_whatsapp_connection_commands.cjs` aceita `NORIA_ROUTER_CODE_FILE` para rodar contra o nó gerado. |
| `943027e` | `app/src/features/settings/utils/businessHours.js` lê o formato por dia, junta os dias com o mesmo horário e ignora campos auxiliares (`timezone`, `*_by`). |
| `085b26a` | O gerador projeta no nó os comandos do Kanban e a checagem de membro da fonte, que recebe os papéis aceitos. Teste novo: `scripts/test_kanban_flow_commands.cjs`. |

## Publicação no n8n (autorizada pelo responsável em 04/12)

- **Origem do build.** Roteador `3N5oN6sxtir9lFrA`, gerado do commit `085b26a` (por cima de `908d0e8`, o último da `dev` remota), a partir do export ativo baixado logo antes.
- **Versão.** `e713cc8e-e053-466e-b8e1-75b1aaa6910f` (02/12 19:50 UTC) → `7743bd17-ded0-413a-800a-41ef2534350d` (04/12 14:44:42 UTC).
- **O que mudou.**
  - "Executar Comando1" (+131/−4): comandos de conexão do WhatsApp, comandos do Kanban e checagem de membro com papéis.
  - "Registrar Mensagem na Fila": rótulo `core_revision` de `2026_11_27` para `2026_12_04`, igual ao do motor publicado hoje.
  - Conexões, settings e os outros 93 nós ficaram iguais.
- **Travas conferidas.** A versão ativa era igual ao backup e não havia rascunho. O código novo compila, e o código ativo foi conferido por hash depois da publicação.

## Verificação

- **Testes.**
  - Kanban: 6/6 e WhatsApp: 13/13, na fonte e no nó gerado. Antes da correção, o nó gerado falhava com `command nao suportado` (Kanban: 5 de 6; WhatsApp: 13 de 13).
  - Painel: 1125/1125.
  - O build é idempotente: gerar de novo a partir do export publicado produz o mesmo nó.
- **Produção.**
  - Chamei o webhook `magia-command` sem login. Os cinco comandos responderam `Authorization Bearer ausente`, ou seja, foram reconhecidos. Um comando inexistente continuou recusado com `command nao suportado`.
  - Nenhuma execução com erro em nenhum workflow desde 14:44.
- **Banco (só leitura).**
  - `reorder_kanban_columns(p_tenant_id uuid, p_board_id uuid, p_positions jsonb)` existe e a service role pode executá-la.
  - Nenhuma coluna está sem `automation_key` nos 11 quadros.

## Limitações

- **Conexão do WhatsApp.** Só dono ou administrador pode conectar ou desconectar. Empresa sem `EVOLUTION_API_URL_/KEY_/INSTANCE_<SLUG>` no n8n recebe a orientação "ainda não está configurado".
- **Kanban com IA.**
  - Só dono, administrador ou gestor pode usar.
  - A sugestão usa `GEMINI_MODEL`/`GEMINI_API_KEY` do n8n (padrão `gemini-2.5-flash-lite`), sem reserva de orçamento por tenant, como os demais textos do roteador. Cada clique faz uma chamada.
- **`broadcast_campaign`.** O comando existe na fonte e continua fora do nó. O painel não o chama, porque os disparos passam pelo worker, então ficou fora desta publicação.
- **Teste do gerador.** `scripts/test_build_noria_workflows.cjs` continua falhando na checagem de `binaryMode` das settings. A falha já existia antes destas mudanças.

## Rollback

- **n8n.** Reative a versão `e713cc8e-e053-466e-b8e1-75b1aaa6910f` do roteador `3N5oN6sxtir9lFrA` no histórico do workflow. Os dois botões do painel voltam a dar erro, mas o atendimento não é afetado.
- **Código.**
  - Gerador: reverta `085b26a` e `43faf6f`.
  - Card de horário: reverta `943027e`. A Vercel publica a partir da `dev`.
