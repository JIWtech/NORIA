# Mensagens automáticas de agendamento: pós-atendimento e lembrete (plano, 05/12/2026)

Pedido do Ian (05/12) para a Arte Bronze. A prioridade é a mensagem de pós-atendimento, enviada 24 horas depois do atendimento, com os cuidados com o bronze e o convite de manutenção. O lembrete 24 horas antes do horário vem em segundo. Nenhum tenant tem essas mensagens hoje. A plataforma ganha a função de forma genérica, e cada tenant liga a sua pela configuração em `tenant_settings.settings.appointment_messages`. As duas nascem desligadas.

**Mudança do João (05/12):** nenhum texto fixo. A configuração traz os fatos e o objetivo de cada mensagem, e o Gemini escreve a frase com o tom e a persona do tenant. O desenho abaixo já está com essa mudança.

## O que existe hoje

- **Agendamentos:** ficam em `appointments`. A IA do motor do salão grava o pedido como `pending_confirmation`. Quando a Thaís aprova pelo Kanban, o `command_router` muda o status para `confirmed` e grava `metadata.confirmed_at`.
- **Painel:** edita data e hora pela `magia_update_appointment` (034), sem avisar a cliente. Cancelar grava `cancelled` e arquivar grava `completed`, as duas pela `magia_close_appointment`. Com `appointment_outcome_tracking`, o painel também registra o desfecho pela `magia_mark_appointment_outcome` (030): "Compareceu" grava `completed` e "Não veio" grava `no_show`.
- **Arte Bronze:** herda `appointment_outcome_tracking` do Salon, pela cópia de configurações via Rharo. O SQL desta entrega confere isso antes de gravar.
- **Por que não reaproveitar os follow-ups:** a fila `follow_up_jobs` (019/021) é de recuperação de conversa. Os gatilhos dela cancelam os jobs pendentes quando a cliente escreve, quando a IA responde de novo e quando existe agendamento futuro. Com isso, o lembrete seria cancelado justamente por existir o agendamento, e o pós-atendimento cairia com qualquer "obrigada" da cliente. A fila também exige um `channel_events` como âncora.
- **Agendador:** o gatilho "Verificar Follow-ups Vencidos" do roteador compartilhado (`3N5oN6sxtir9lFrA`) roda a cada minuto e alimenta "Processar Follow-ups" e "Processar Disparos". Os follow-ups respeitam o horário de silêncio do tenant: `settings.follow_up_quiet_hours`, das 21h às 6h por padrão, no fuso do tenant.
- **Gemini:** o motor do salão escolhe o modelo por `settings.ai_model`, depois o `model` do primeiro agente Gemini do tenant (`ai_agents`), depois `GEMINI_MODEL` e por fim `gemini-2.5-flash-lite`. A chave vem de `GEMINI_API_KEY`. Toda chamada passa pela reserva `magia_gemini_reserve`, que aplica o limite diário do tenant (`settings.gemini_daily_limit`, 500 por padrão) e, quando configurado, o controle compartilhado de RPM, TPM e RPD.

## Desenho

**Onde a mensagem é agendada.** Nada é agendado com antecedência. O prazo de cada mensagem sai do próprio agendamento, a cada minuto:
- Pós-atendimento: vence 24 horas depois do fim do atendimento (`ends_at`, ou `starts_at` quando não houver fim). Pode sair até `send_window_minutes` depois disso (12 horas por padrão). Passado esse prazo, não sai mais.
- Lembrete: vence 24 horas antes de `starts_at` e pode sair até `min_lead_minutes` antes do horário (2 horas por padrão).

Como tudo é calculado na hora, o desenho cobre sozinho os casos de remarcar, cancelar e marcar falta. Também não há mensagens velhas acumuladas quando o recurso é ligado ou quando o n8n volta de uma queda.

**Um envio por agendamento.** A tabela nova `appointment_message_jobs` é um livro de envios. A chave única é `(appointment_id, kind, slot_at)`, em que `slot_at` é o `starts_at` do momento do envio. A RPC `magia_claim_appointment_messages` insere a linha com `on conflict do nothing` e só devolve o que inseriu. Duas execuções simultâneas do n8n não mandam a mesma mensagem duas vezes. Uma linha presa em envio, com o lease vencido, vira `uncertain` e nunca é reenviada. A regra é a mesma dos follow-ups.

**O que dispara e o que cancela.**

| Mensagem | Sai quando | Não sai quando |
| --- | --- | --- |
| Pós-atendimento | O status está em `statuses` (padrão `completed` e `done`, que é o "Compareceu" ou o encerramento como concluído) e passaram 24 horas do fim. | Cancelado, falta (`no_show`), sem "Compareceu", sem WhatsApp, opt-out de divulgação ou a janela venceu. |
| Lembrete | O status está em `statuses` (padrão `confirmed` e `scheduled`) e faltam até 24 horas para o horário. | Cancelado, desmarcado, falta, pedido ainda não aprovado, aprovação feita a menos de 24 horas do horário (a confirmação acabou de sair) ou menos de 2 horas para o horário. |

- **Remarcar:** muda o `starts_at`. O lembrete do horário antigo deixa de valer, e o novo horário ganha o próprio lembrete.
- **Conferência antes de enviar:** logo antes do envio, a RPC `magia_check_appointment_message` confere de novo o status, o horário, a chave ligada e o horário de silêncio. A regra de prazo é a mesma da reserva, numa função SQL só (`magia_appointment_message_blocker`). Ela separa o "ainda não venceu" (`not_due`) do "a janela acabou" (`expired`).

**Horário de silêncio.** As mensagens usam a mesma chave e o mesmo padrão dos follow-ups (`follow_up_quiet_hours`, das 21h às 6h), no fuso do tenant. A reserva não pega nada dentro da janela. A mensagem sai no primeiro minuto depois dela, se ainda estiver no prazo. Se a janela começar entre a reserva e o envio, a linha é liberada para a próxima rodada.

**O texto é do Gemini.** Nenhuma frase fica no CORE nem na configuração. Cada tipo de mensagem traz:
- `objective`: o que a mensagem precisa fazer, na ordem;
- `facts`: os fatos que ela pode usar, como os cuidados depois do bronze e o prazo da manutenção;
- `max_chars`, opcional: o tamanho máximo, 600 por padrão e nunca acima de 900;
- `questions`, opcional: quantas perguntas a mensagem deve ter.

A chave `appointment_messages.voice` diz quem escreve e o tom. Sem ela, vale o `settings.tone` do tenant. O despachante monta para o Gemini um contexto fechado: a voz, o objetivo, os fatos, o primeiro nome da cliente, os serviços, o dia por extenso, a data curta, a hora e o dia relativo (`ontem`, `hoje` ou `amanhã`), no fuso do tenant. O prompt completo do tenant não vai junto. Assim, a mensagem não tem preço, agenda livre nem outro fato fora do que a configuração autorizou. As instruções genéricas ficam no CORE: escrever uma mensagem só, cumprir o objetivo na ordem, usar só os fatos dados, não citar valores, não inventar e responder no JSON pedido.

O modelo e a chave são os mesmos do atendimento do tenant: `settings.ai_model`, depois o agente Gemini do tenant, depois `GEMINI_MODEL`, e `GEMINI_API_KEY`. Não há chave nova. A chamada passa pela mesma reserva `magia_gemini_reserve` dos follow-ups e do CORE.

**Auditoria antes do envio.** O texto do Gemini só sai se passar por todas estas conferências, que são determinísticas:
- não está vazio e não passa de `max_chars`;
- não cita dinheiro (`R$`, `reais` ou valor com centavos);
- todo número do texto aparece nos fatos, no objetivo, na data ou na hora;
- dia da semana e mês citados aparecem no contexto;
- `ontem`, `hoje` e `amanhã` batem com o dia relativo calculado;
- o nome do serviço sai com a grafia do agendamento: palavra a até duas letras de distância de um serviço, mas diferente dele (outra língua, sem acento), reprova;
- não tem link, `@` nem marcador interno (`[ACAO:`, `[HUMANO_SOLICITADO]`, chaves) fora do contexto;
- tem exatamente `questions` perguntas, quando a configuração pedir.

A guarda de preço do motor (`createPriceGuard`) compara valores com o catálogo. Aqui nenhum valor é permitido, então a regra de dinheiro acima basta e não depende do catálogo.

**Nova tentativa, sem frase pronta.** Se o Gemini falhar, a reserva de cota recusar ou a auditoria reprovar, nada é enviado e não há texto de reserva. A linha vai para `retry`, com o motivo, e volta na rodada seguinte depois de uma espera de 10, 20, 40 e 80 minutos. São no máximo 5 tentativas, o que limita o custo de um problema persistente. A reserva reavalia cada `retry` contra o agendamento atual:
- a janela acabou: `failed`, com `window_expired` e o último motivo;
- a quinta tentativa falhou: `failed`, com `attempts_exhausted` e o último motivo;
- cancelado, falta, remarcado, desligado ou opt-out: `cancelled`, com o motivo;
- horário de silêncio: espera.

Configuração inválida, como objetivo vazio, vira `failed` na hora, sem chamar o Gemini.

**Isolamento por tenant.**
- As RPCs são só do `service_role`.
- A reserva cruza o tenant pelo `tenant_id` do agendamento e pela configuração do próprio tenant. O contexto do Gemini só leva dados desse tenant e desse agendamento.
- O envio usa as credenciais Evolution com o sufixo do slug e o canal que bate com a instância, como nos follow-ups.
- O evento é gravado em `channel_events` com o mesmo tenant: `sender_type` `assistant`, `service` `appointment_aftercare` ou `appointment_reminder`, `ai_provider` `gemini`, com o modelo e o uso de tokens.
- O RLS fecha a tabela nova para `anon` e `authenticated`.

**Custo.**
- Uma chamada ao Gemini por mensagem enviada. Só há chamada extra quando o Gemini falha ou a auditoria reprova, e a nova tentativa tem espera e limite de 5.
- Com o recurso desligado, nenhuma chamada ao Gemini e nenhuma execução nova no n8n: a função roda no mesmo gatilho de um minuto, num nó novo ao lado dos follow-ups.
- A única chamada extra é uma RPC por minuto. Ela lê só as linhas de `tenant_settings` com a chave ligada e as linhas em `retry`. Sem nenhuma, volta vazia sem ler `appointments`.
- Os testes automáticos usam um Gemini falso.

**Opt-out.** O pós-atendimento leva um convite de manutenção, então não sai para quem pediu para não receber divulgação (`broadcast_opt_outs`). O lembrete é transacional e sai normalmente.

**Resposta da cliente.** A resposta ao pós-atendimento cai na conversa normal. O prompt v2.3 da Arte Bronze já passa elogio, ardência e desconforto para a equipe. Não há fluxo novo.

## Configuração da Arte Bronze

- **Voz:** a Thaís, da Arte Bronze, em primeira pessoa, tratando a cliente no feminino, com carinho e emojis com leveza, e assinando como Thaís.
- **Pós-atendimento**, nesta ordem: perguntar como ficou o bronze, com uma pergunta só, curta e leve, sem formulário nem nota de 0 a 10; lembrar os cuidados depois do bronze; convidar para a manutenção de 3 a 15 dias depois da sessão. Os fatos vêm do prompt v2.3 e do catálogo. O questionário fala em 5 a 15 dias, e o prazo de 3 ou 5 dias fica para confirmar com a Thaís.
- **Lembrete:** confirmar a presença, com o dia, a hora e o serviço, e lembrar o preparo e o que trazer. Sem `questions`: nos cenários com o Gemini real, o pedido de confirmação às vezes veio sem "?", e a contagem exata reprovava um texto correto.
- **Manutenção:** só máquina e combo têm manutenção no catálogo, então quem fez só Intensificação ou Clareamento dos pelos não recebe o convite. O convite não cita valor, porque a manutenção da Máquina 360 está sem valor fora da Black.

```json
"appointment_messages": {
  "voice": "Quem escreve e o tom.",
  "aftercare": { "enabled": false, "delay_minutes": 1440, "anchor": "end", "send_window_minutes": 720,
                 "statuses": ["completed", "done"], "objective": "...", "facts": ["..."], "max_chars": 500, "questions": 1 },
  "reminder":  { "enabled": false, "lead_minutes": 1440, "min_lead_minutes": 120,
                 "statuses": ["confirmed", "scheduled"], "objective": "...", "facts": ["..."], "max_chars": 550 }
}
```

## Entregas

1. Migração pendente `supabase/migrations_pending_review/20261205150000_appointment_messages.sql`, com rollback e sem aplicar. Inclui a tabela, as RPCs (reserva, conferência, nova tentativa, encerramento e liberação), o RLS e os índices. É testada com PGlite em `scripts/test_appointment_messages_sql.cjs`.
2. Despachante `n8n/code/whatsapp_appointment_messages_dispatch.js`, num nó novo do roteador ligado ao gatilho de um minuto, testado com Gemini falso em `scripts/test_appointment_messages_dispatch.cjs`. O build projeta o nó, e o workflow não é publicado.
3. TDD incremental: primeiro o pós-atendimento, depois o lembrete, depois o Gemini com auditoria e nova tentativa. Cada incremento tem o próprio commit.
4. `clients/arte_bronze/08_mensagens_agendamento.sql`, com rollback. Grava as duas mensagens desligadas, com voz, objetivo e fatos, e confere `appointment_outcome_tracking`. O README é atualizado.
5. Cenários com o Gemini real, um de cada vez, sem enviar WhatsApp, para conferir o tom, os fatos e a pergunta de feedback.

## Cenários com o Gemini real (05/12, autorizados pelo João)

Os cenários rodaram pelo caminho do despachante, com a migração e o `08` num banco local, o modelo `gemini-3.5-flash-lite` (o redator do Rharo, copiado pela Arte Bronze no onboarding) e o Evolution falso. Nenhum WhatsApp saiu e o Supabase de produção não foi consultado. Foi um cenário por execução, com o cliente do simulador: chave só no processo, teto de 5 chamadas e parada no 429. No total, foram 12 chamadas e 9.191 tokens, sem nenhum 429.

| Cenário | Resultado |
| --- | --- |
| Pós-atendimento, Máquina 360 | Enviado (302 caracteres, uma pergunta). |
| Pós-atendimento, Combo Chora Boy Express | A primeira versão foi barrada com duas perguntas, porque o convite virou pergunta. A instrução passou a pedir convite afirmativo, e a segunda versão foi enviada (338 caracteres). |
| Pós-atendimento, Intensificação | Enviado sem convite de manutenção, como pedem os fatos (224 caracteres). |
| Pós-atendimento sem nome (só telefone) | Enviado com "maravilhosa", sem inventar nome (359 caracteres). |
| Lembrete, Máquina Express, amanhã às 17h | Enviado (418 caracteres). |
| Lembrete, Combo Chora Boy 360, amanhã às 9h30 | Enviado (391 caracteres). |
| Lembrete, Intensificação, amanhã às 20h | A primeira versão escreveu "Intensificación" e passou: a auditoria ganhou a regra do nome do serviço. A segunda pediu a confirmação sem "?" e foi barrada pela contagem exata: o lembrete deixou de ter `questions`. A terceira foi enviada (277 caracteres). |
| Auditoria reprova (limite de 80 caracteres) | Barrada por tamanho (181 caracteres). Nada saiu e a linha foi para nova tentativa. |

Em todos os textos, a voz ficou no feminino, com "minha maravilhosa" ou "linda", e com assinatura da Thaís. Nenhum citou valor ou fato fora do contexto. Todo pós-atendimento trouxe a pergunta de feedback. Os lembretes trouxeram o dia relativo e a hora certos. Os textos ficaram entre 224 e 418 caracteres, mais longos que as 1 a 3 frases do atendimento. Se a Thaís quiser mais curto, basta baixar o `max_chars`.

## Limites

- Nada vai para produção: não há migração aplicada, workflow publicado, push nem WhatsApp real.
- `02_desligar.sql` não mexe nesta chave. Para parar as mensagens, use `enabled=false` ou o rollback do `08`.
- A voz, os objetivos e os fatos precisam do aval da Thaís ou do Ian antes de ligar.
- O pós-atendimento só sai se a Thaís marcar "Compareceu". Sem a marcação, não sai. O Ian aceitou esse limite em 05/12.
