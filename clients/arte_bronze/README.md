# Arte Bronze

O tenant **Arte Bronze** (Thaís Arte Bronze, clínica de bronzeamento em São Gonçalo) usa os seguintes identificadores:

- `tenant_slug`: `arte_bronze`
- `tenant_id`: `a2defb01-44f8-4eb4-ac28-2b420c995a4c`
- instância Evolution: `testes_arte_bronze`, número 5521994037748
- workflow n8n: `s8PSiFqzw3mMfrjG`

O tenant roda no mesmo motor e adaptador do I&C Salon e do Rharo, pelo perfil `arte_bronze` em [`clients/ic_saloon/tenant_profiles.cjs`](../ic_saloon/tenant_profiles.cjs). Esse perfil tem `addressing: 'feminine'`: o público é feminino, e o revisor aceita “minha maravilhosa” e outros tratamentos no feminino.

Com esse motor, a IA não confirma horário sozinha. Ela registra o pedido e a Thaís aprova pelo painel, como pede o item 36 do questionário.

As regras vêm do [questionário respondido pela Thaís](../../docs/escopo_clientes/arte_bronze/). A NB Bronze serviu de referência de segmento, mas não de motor: a EXT da Núbia é presa ao slug `clinica_nubia_oficial`.

## Arquivos

| Arquivo | O que faz |
| --- | --- |
| [`01_onboarding.sql`](01_onboarding.sql) | Cria o tenant desligado. Inclui configurações, prompt `arte_bronze_recepcao_v1`, catálogo com 11 itens, Kanban com 10 colunas, canal, equipe (Thaís), fila de turnos, origem de ingress e follow-up desligado. |
| [`01_onboarding_rollback.sql`](01_onboarding_rollback.sql) | Desfaz o onboarding. Só funciona antes de haver conversas reais. |
| [`02_ativar.sql`](02_ativar.sql) | Liga a IA e a origem de ingress. |
| [`02_desligar.sql`](02_desligar.sql) | Desliga a IA e a origem de ingress, sem apagar dados. |

## Ativação

1. Configurar as variáveis no `noria-ingress-artebronze` (Easypanel), e também no n8n e no n8n-runner, com o sufixo `_ARTE_BRONZE`. Depois reiniciar os três. Os valores secretos ficam fora do Git.
2. Rodar `01_onboarding.sql` no SQL Editor do Supabase.
3. Conferir `GET /healthz` do ingress.
4. Rodar `02_ativar.sql` e testar pelo WhatsApp.

Já feito em 04/12/2026:
- O workflow `s8PSiFqzw3mMfrjG` foi publicado e ativado.
- O ramo `arte_bronze` foi incluído no nó "CORE | Motor conversacional único" do roteador. A versão anterior do roteador era `7743bd17`.
- O webhook da instância aponta para `https://auton8n-noria-ingress-artebronze.tplv5d.easypanel.host/ingress`, com cabeçalho `Authorization`, `MESSAGES_UPSERT`, sem base64.

**Rollback do n8n:**
- Republicar o roteador sem o ramo `arte_bronze`, ou seja, voltar a expressão do nó ao estado com só `ic_salon` e `rharo`.
- Desativar `s8PSiFqzw3mMfrjG`.

## Ajustes de 04/12/2026 (v2) e fim da Black

[`03_ajustes_divulgacao.sql`](03_ajustes_divulgacao.sql) leva o prompt para `arte_bronze_recepcao_v2_divulgacao`. As fontes foram as artes de divulgação da Thaís e as respostas do Shtorache. O rollback está em [`03_ajustes_divulgacao_rollback.sql`](03_ajustes_divulgacao_rollback.sql).

- **Preços:** passam a ser os da promoção Black, prorrogada até 10/12/2026.
- **Manutenção:** separada por máquina (Express R$ 50,00, 360 R$ 90,00).
- **Pix:** chave 21995443348, que é o WhatsApp da arte, com titular Thaís Souza.
- **Duração:** 15 minutos para o clareamento dos pelos e para a intensificação.
- **Idade:** a partir de 14 anos.
- **Feriados:** nenhum dia fechado.
- **Endereço:** Lote 26, como na arte, e as linhas de ônibus 12, 12C, 17B e 492.
- **Máquinas:** os diferenciais de cada máquina entram no prompt.
- **Item 52:** a IA diz que alguém da equipe vai continuar o atendimento e passa a conversa, sem recusar ninguém.

[`05_sinal_combos_horarios_black.sql`](05_sinal_combos_horarios_black.sql) leva o prompt para a v2.1 (`arte_bronze_recepcao_v2_1_black`). O rollback está em [`05_sinal_combos_horarios_black_rollback.sql`](05_sinal_combos_horarios_black_rollback.sql).

- **Sinal dos Combos Chora Boy:** 30% do valor. Na Black fica R$ 27,00 e R$ 45,00; depois, R$ 30,00 e R$ 48,00.
- **Horários especiais da semana da Black:** cadastrados como exceção por data em `business_hours.date_hours`:
  - 05/12: 07 às 19h
  - 06/12: 07 às 12h
  - 07/12: 07 às 19h
  - 08/12: 07 às 13h
  - 09/12: 07 às 14h
  - 10/12: 07 às 20h
- **Suporte no motor:** o `date_hours` veio com esta mudança. Funciona assim:
  - a data especial prevalece sobre o feriado e o dia da semana;
  - um pedido fora desse horário não é gravado;
  - o revisor recebe as datas futuras.
  - Só o workflow da Arte Bronze foi republicado (versão `ca280077` em 05/12/2026; a anterior era `927a271a`). Tenants sem `date_hours` não mudam.

[`06_sinal_sem_reais.sql`](06_sinal_sem_reais.sql) leva o prompt para a v2.2 (`arte_bronze_recepcao_v2_2_sinal`). O rollback está em [`06_sinal_sem_reais_rollback.sql`](06_sinal_sem_reais_rollback.sql).

- **Problema (teste de 05/12):** a cliente perguntou o preço da 360. O rascunho deu os R$ 110,00 e também “o valor regular é R$ 130,00”, que estava nas notas do catálogo. O auditor de preço (`clients/ic_saloon/price_guard.cjs`) só aceita o preço cadastrado do serviço e reprova sinal em reais. A reescrita não coube no prazo, saiu o texto padrão “A Thaís confirma o valor certinho” e a conversa seguiu para o agendamento sem o preço.
- **Correção:** nada que a IA lê traz valor regular nem sinal em reais (prompt, `payment.deposit_rule` e notas do catálogo). Nos combos, o sinal é dito como 30%. Nas máquinas, a IA diz que há sinal e que a Thaís envia o valor junto com o Pix.
- **Regra para o futuro:** nas notas do catálogo, não escreva nenhum valor em reais além do preço do próprio serviço.
- **Segundo problema (mesmo dia, já com a v2.2):** o rascunho “Nossa Máquina 360 é ..., tudo isso por R$ 110,00” também foi recusado. O auditor isolou a cifra num trecho próprio, longe do nome do serviço, e a guarda não achava “Máquina 360” nesse trecho. A guarda (`clients/ic_saloon/price_guard.cjs`, commit `7b7465e`) agora procura o nome na frase inteira do trecho de preço. Outro serviço na mesma frase ainda torna o preço ambíguo.
  - Só o workflow da Arte Bronze foi republicado: versão `2df3eae4` em 05/12/2026, a anterior era `ca280077`.
  - O I&C Salon e o Rharo recebem a correção na próxima publicação deles.

[`07_prompt_revisado.sql`](07_prompt_revisado.sql) leva o prompt para a v2.3 (`arte_bronze_recepcao_v2_3_revisado`), com o prompt revisado por inteiro. O rollback está em [`07_prompt_revisado_rollback.sql`](07_prompt_revisado_rollback.sql).

O teste das 01h de 05/12 (“Quero fazer a unha do pé”) mostrou quatro problemas:

- **Serviço que o espaço não faz:** o prompt mandava não dizer que o espaço não faz. A recusa da IA foi trocada por “vou pedir para a equipe confirmar” e a conversa passou para a equipe.
  - Agora o prompt diz que o espaço faz só bronzeamento (item 9 do questionário) e lista o que não faz: unha, cabelo, sobrancelha, cílios, depilação, maquiagem, limpeza de pele, massagem, drenagem, outros serviços de estética e venda de produtos.
  - A IA responde sozinha, sem passar para a equipe.
  - Outro tipo de bronze que não está no catálogo (a jato, autobronzeador, fita) vai para a equipe.
- **Aviso fora de hora:** a resposta abriu com “A equipe ainda vai confirmar o horário” sem haver horário. A “regra prioritária” no topo do prompt saiu de lá. O aviso agora fica na coleta do agendamento, só na resposta logo depois de a cliente dar dia e hora.
- **Thaís em terceira pessoa:** a IA se apresenta como Thaís (item 44), mas o prompt e os textos diziam “vou pedir para a Thaís”. Agora o que depende de alguém do espaço é “a equipe”. Isso vale para o prompt, os textos de agendamento, a mensagem de falha, o texto de preço, a regra do sinal e as notas do catálogo.
- **Termos do bronze:** a cliente perguntou “Marquinha de que?”. A IA explica os termos do bronze quando a cliente não entende, e a primeira mensagem diz que é um espaço de bronzeamento.

**Cumprimento de madrugada:** o motor dizia “bom dia” à 1h. Agora o bom dia vai das 5h às 12h, e antes das 5h é boa noite (`salon_engine.js` e o revisor no adaptador). O workflow da Arte Bronze foi republicado na versão `e8c9e26f` em 05/12/2026; a anterior era `2df3eae4`.

[`08_combo_e_coleta.sql`](08_combo_e_coleta.sql) leva o prompt para a v2.4 (`arte_bronze_recepcao_v2_4_combo`). O rollback está em [`08_combo_e_coleta_rollback.sql`](08_combo_e_coleta_rollback.sql). Os ajustes vêm do teste de 05/12 às 01h21 (Maggie), em pontos que a v2.3 ainda não cobria:

- **Combo Chora Boy:** a IA inventava o que é o combo, e a cliente não entendeu se era outra coisa ou a própria Máquina 360.
  - Agora o prompt diz que o combo é um serviço próprio, em duas versões (360 e Express), e que a IA fala só de nome, máquina, duração e preço.
  - Se perguntarem o que vem no combo, a IA passa para a equipe.
- **“Ok, no aguardo” com dado faltando:** a IA repetia a pergunta. Agora explica que o pedido ainda não foi registrado e pede só o que falta. Dias ou turno em aberto viram um pedido de dia e hora exatos.
- **Nota sobre a duração:** “as durações incluem a montagem” só aparece se perguntarem sobre o tempo.

**Turno com duas mensagens (teste de 06/12, já com a v2.4):** a cliente mandou “amanhã umas 9 ta bom” e, dois segundos depois, “demora muito?”. As duas foram agrupadas num turno só, como devem. A conversa caiu em “Vou pedir para a equipe continuar” por uma sequência de falhas internas:
- O revisor aprovou o registro, mas o `evidence_id` dele não conferiu com o id da evidência do nome.
- A reescrita citava “Máquina 360” e “9h”. Esses números chamaram o auditor de preço, que devolveu um relatório inválido.
- O rascunho levou 27 s no Gemini, e não sobrou tempo para outra reescrita.

Correção no motor (commit `4320bc3`):
- O auditor de preço só é chamado quando há número que pode ser valor. Números do nome de um serviço do catálogo, hora, data, duração, porcentagem, parcelas e idade não contam. Cifra com R$ ou “reais” sempre conta.
- O revisor recebe ids curtos (`n1`, `n2`) para a evidência do nome.
- Apresentar-se como Thaís deixou de ser lido como “citar profissional sem a pessoa pedir”. A correção trocava por “Sou a nova assistente”.

Só o workflow da Arte Bronze foi republicado: versão `3ebf8f04` em 07/12/2026; a anterior era `e8c9e26f`.

**Ponto em aberto:** quando a cliente dá o horário e faz uma pergunta no mesmo turno, um registro bem-sucedido responde só com o texto padrão de pedido recebido, e a pergunta fica sem resposta. Corrigir isso muda o contrato entre o adaptador e o motor, então depende de decisão do responsável.

Em **11/12/2026**, rodar [`04_fim_black.sql`](04_fim_black.sql), que exige o `08` aplicado. Ele faz três coisas:
- volta os preços regulares, com notas sem valor de sinal em reais;
- tira do prompt os preços e os horários da Black;
- desativa a manutenção da Máquina 360, porque o valor regular ainda vai ser definido.

## Decisões e pontos em aberto

- **Composição do Combo Chora Boy:** fora de escopo. A IA não descreve.
- **Manutenção da Máquina 360:** os R$ 90,00 valem só na Black. O novo valor vai ser definido depois (card no Trello).
- **Titular do Pix:** Thaís Souza, confirmado.
- **Endereço:** o questionário diz Lote 27 e a arte diz Lote 26. Usamos o 26.
- **Lembrete de 24 horas, mensagem de pós-atendimento e convite de manutenção (5 a 15 dias):** autorizados no questionário, mas não configurados.
- **Follow-up de recuperação (2 horas, 1 dia e 5 dias):** criado desligado. Ligar só com autorização, porque envia mensagens reais.
