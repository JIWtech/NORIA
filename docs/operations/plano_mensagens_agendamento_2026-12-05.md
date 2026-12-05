# Mensagens automáticas de agendamento: pós-atendimento e lembrete (plano, 05/12/2026)

Pedido do Ian (05/12) para a Arte Bronze. A prioridade é a mensagem de pós-atendimento, enviada 24 horas depois do atendimento, com os cuidados com o bronze e o convite de manutenção. O lembrete 24 horas antes do horário vem em segundo. Nenhum tenant tem essas mensagens hoje. A plataforma ganha a função de forma genérica, e cada tenant liga a sua pela configuração em `tenant_settings.settings.appointment_messages`. As duas nascem desligadas.

## O que existe hoje

- **Agendamentos:** ficam em `appointments`. A IA do motor do salão grava o pedido como `pending_confirmation`. Quando a Thaís aprova pelo Kanban, o `command_router` muda o status para `confirmed` e grava `metadata.confirmed_at`.
- **Painel:** edita data e hora pela `magia_update_appointment` (034), sem avisar a cliente. Cancelar grava `cancelled` e arquivar grava `completed`, as duas pela `magia_close_appointment`. Com `appointment_outcome_tracking`, o painel também registra o desfecho pela `magia_mark_appointment_outcome` (030): "Compareceu" grava `completed` e "Não veio" grava `no_show`.
- **Arte Bronze:** herda `appointment_outcome_tracking` do Salon, pela cópia de configurações via Rharo. O SQL desta entrega confere isso antes de gravar.
- **Por que não reaproveitar os follow-ups:** a fila `follow_up_jobs` (019/021) é de recuperação de conversa. Os gatilhos dela cancelam os jobs pendentes quando a cliente escreve, quando a IA responde de novo e quando existe agendamento futuro. Com isso, o lembrete seria cancelado justamente por existir o agendamento, e o pós-atendimento cairia com qualquer "obrigada" da cliente. A fila também exige um `channel_events` como âncora.
- **Agendador:** o gatilho "Verificar Follow-ups Vencidos" do roteador compartilhado (`3N5oN6sxtir9lFrA`) roda a cada minuto e alimenta "Processar Follow-ups" e "Processar Disparos". Os follow-ups respeitam o horário de silêncio do tenant: `settings.follow_up_quiet_hours`, das 21h às 6h por padrão, no fuso do tenant.

## Desenho

**Onde a mensagem é agendada.** Nada é agendado com antecedência. O prazo de cada mensagem sai do próprio agendamento, a cada minuto:
- Pós-atendimento: vence 24 horas depois do fim do atendimento (`ends_at`, ou `starts_at` quando não houver fim). Pode sair até `send_window_minutes` depois disso (12 horas por padrão). Passado esse prazo, não sai mais.
- Lembrete: vence 24 horas antes de `starts_at` e pode sair até `min_lead_minutes` antes do horário (2 horas por padrão).

Como tudo é calculado na hora, o desenho cobre sozinho os casos de remarcar, cancelar e marcar falta. Também não há mensagens velhas acumuladas quando o recurso é ligado ou quando o n8n volta de uma queda.

**Um envio por agendamento.** A tabela nova `appointment_message_jobs` é um livro de envios. A chave única é `(appointment_id, kind, slot_at)`, em que `slot_at` é o `starts_at` do momento do envio. A RPC `magia_claim_appointment_messages` insere a linha com `on conflict do nothing` e só devolve o que inseriu. Duas execuções simultâneas do n8n não mandam a mesma mensagem duas vezes. Uma linha presa em envio, com o lease vencido, vira `uncertain` e nunca é reenviada. A regra é a mesma dos follow-ups.

**O que dispara e o que cancela.**

| Mensagem | Sai quando | Não sai quando |
| --- | --- | --- |
| Pós-atendimento | O status está em `statuses` (padrão `completed` e `done`, que é o "Compareceu" ou o encerramento como concluído) e passaram 24 horas do fim. | Cancelado, falta (`no_show`), pedido não aprovado, sem WhatsApp, ou a janela venceu. |
| Lembrete | O status está em `statuses` (padrão `confirmed` e `scheduled`) e faltam até 24 horas para o horário. | Cancelado, desmarcado, falta, pedido ainda não aprovado, aprovação feita a menos de 24 horas do horário (a confirmação acabou de sair) ou menos de 2 horas para o horário. |

- **Remarcar:** muda o `starts_at`. O lembrete do horário antigo deixa de valer, e o novo horário ganha o próprio lembrete.
- **Conferência antes de enviar:** logo antes do envio, a RPC `magia_check_appointment_message` confere de novo o status, o horário, a chave ligada e o horário de silêncio. A regra de prazo é a mesma da reserva, numa função SQL só (`magia_appointment_message_due`).

**Horário de silêncio.** As mensagens usam a mesma chave e o mesmo padrão dos follow-ups (`follow_up_quiet_hours`, das 21h às 6h), no fuso do tenant. A reserva não pega nada dentro da janela. A mensagem sai no primeiro minuto depois dela, se ainda estiver no prazo. Se a janela começar entre a reserva e o envio, a linha é liberada para a próxima rodada.

**Texto por tenant.** O texto vem de `appointment_messages.<tipo>.template`, com os marcadores `{nome}` (primeiro nome), `{servicos}`, `{data}` e `{hora}`. Data e hora seguem o formato da confirmação do pedido. Nenhum texto fica no CORE e não há chamada ao Gemini: a mensagem é fixa, aprovada pelo tenant e sem custo de modelo. O despachante recusa e marca `failed` quando o modelo:
- está vazio;
- passa de 900 caracteres;
- tem marcador sem valor;
- cita valor em dinheiro (`R$` ou `reais`).

**Isolamento por tenant.**
- As RPCs são só do `service_role`.
- A reserva cruza o tenant pelo `tenant_id` do agendamento e pela configuração do próprio tenant.
- O envio usa as credenciais Evolution com o sufixo do slug e o canal que bate com a instância, como nos follow-ups.
- O evento é gravado em `channel_events` com o mesmo tenant: `sender_type` `assistant`, `service` `appointment_aftercare` ou `appointment_reminder`, `ai_provider` `configured_message`.
- O RLS fecha a tabela nova para `anon` e `authenticated`.

**Custo com o recurso desligado.**
- Não há execução nova no n8n: a função roda no mesmo gatilho de um minuto, num nó novo ao lado dos follow-ups.
- A única chamada extra é uma RPC por minuto. Ela lê só as linhas de `tenant_settings` com a chave ligada e, sem nenhuma, volta vazia sem ler `appointments`.
- Não há Gemini, Evolution nem consultas por tenant.

**Opt-out.** O pós-atendimento leva um convite de manutenção, então não sai para quem pediu para não receber divulgação (`broadcast_opt_outs`). O lembrete é transacional e sai normalmente.

## Configuração (exemplo)

```json
"appointment_messages": {
  "aftercare": { "enabled": false, "delay_minutes": 1440, "anchor": "end", "send_window_minutes": 720,
                 "statuses": ["completed", "done"], "template": "..." },
  "reminder":  { "enabled": false, "lead_minutes": 1440, "min_lead_minutes": 120,
                 "statuses": ["confirmed", "scheduled"], "template": "..." }
}
```

## Entregas

1. Migração pendente `supabase/migrations_pending_review/20261205150000_appointment_messages.sql`, com rollback e sem aplicar. Inclui a tabela, as RPCs, o RLS e os índices. É testada com PGlite em `scripts/test_appointment_messages_sql.cjs`.
2. Despachante `n8n/code/whatsapp_appointment_messages_dispatch.js`, num nó novo do roteador ligado ao gatilho de um minuto, testado em `scripts/test_appointment_messages_dispatch.cjs`. O build projeta o nó, e o workflow não é publicado.
3. TDD incremental: primeiro o pós-atendimento, depois o lembrete. Cada incremento tem o próprio commit.
4. `clients/arte_bronze/08_mensagens_agendamento.sql`, com rollback. Grava as duas mensagens desligadas e confere `appointment_outcome_tracking`. O README é atualizado.

## Limites

- Nada vai para produção: não há migração aplicada, workflow publicado, push nem WhatsApp real.
- `02_desligar.sql` não mexe nesta chave. Para parar as mensagens, use `enabled=false` ou o rollback do `08`.
- Os textos precisam do aval da Thaís ou do Ian antes de ligar.
