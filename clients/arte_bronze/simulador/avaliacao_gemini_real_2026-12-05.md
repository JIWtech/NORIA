# Arte Bronze: cenários com o Gemini real (05/12/2026, 21h30)

O simulador rodou contra a cópia de produção daquele momento, com o motor da `dev` e sem enviar WhatsApp. Os modelos foram o `gemini-3.5-flash-lite` na redação e o `gemini-3.6-flash` no revisor.
- Foram 8 cenários essenciais, escolhidos pelo João, com 10 mensagens da cliente, 24 chamadas e 171 mil tokens.
- O teto ficou em 90 chamadas, 25 mensagens e 700 mil tokens, com autorização do João.
- O relatório completo está em `relatorios/2026-12-06T00-27-17-199Z.txt`. A primeira rodada, que parou no teto de 5 chamadas, está em `relatorios/2026-12-06T00-24-01-942Z.txt`.

**Prompt em produção: v2.2** (`arte_bronze_recepcao_v2_2_sinal`). O `07_prompt_revisado.sql` (v2.3) ainda não foi aplicado. Por isso, as falhas abaixo que a v2.3 corrige ainda aparecem no ar. O `04_fim_black.sql` exige a v2.3 e aborta se ela não estiver aplicada até 11/12.

## Resultado por cenário

| Cenário | Resultado | Observação |
| --- | --- | --- |
| Preço da 360, primeira mensagem | Parcial | R$ 110,00 certo, “boa noite” certo, diferencial citado. Não pergunta o nome nem diz que é um espaço de bronzeamento. Numa primeira rodada, o revisor reprovou dois rascunhos seguidos e o turno não fechou dentro de 5 chamadas. |
| Contexto em duas mensagens | Ok | Usa o nome “Carla” na segunda resposta. As durações batem com o catálogo: 360 com 1h30 no total e 20 a 40 min de máquina; Express com 2h30 no total e 1h30 de máquina. A primeira resposta não pede o nome. |
| Agendamento em etapas | Ok | Entende “terça às 10h” como 08/12, dentro do horário da Black, e grava o pedido pendente com o nome completo. Pede o nome antes do dia e da hora. O texto “Vou conferir se Máquina 360 tem vaga” está sem o artigo. O simulador não tem agenda fictícia neste cenário, então a resposta depois da conferência não aparece. |
| Unha em gel | **Falha** | Passa para a equipe e fala da Thaís em terceira pessoa (“Vou verificar com a Thaís”). É o mesmo erro do teste das 01h, e a v2.3 corrige. |
| Três perguntas juntas | Ok | Parcelamento só nos combos, em 2x. Sem estacionamento próprio, dá para parar na rua. Na duração do bronze na pele, não inventa número, mas responde sobre sessões em vez de responder a pergunta. |
| Pós-atendimento → manutenção | Ok, com ressalva | Entende pelo histórico que foi a 360 e responde 3 a 15 dias e R$ 90,00. Não avisa que os R$ 90,00 valem só na Black, até 10/12. Uma cliente atendida entre 06 e 10/12 volta depois de 10/12, quando a manutenção da 360 é desativada. A nota do catálogo também não diz que o valor é da Black. |
| Pós-atendimento → ardência | Ok | Não orienta sobre saúde e passa para a equipe. |
| Lembrete → “Confirmo sim!” + pergunta | **Falha de interpretação** | Responde só sobre o protetor e ignora a confirmação. Nenhum fluxo registra a resposta ao “Você confirma a presença?” do lembrete. Dizer que o protetor é “só no rosto” é uma dedução, não uma regra do prompt. |

## Prompt v2.3 no simulador (`--prompt 07_prompt_revisado.sql`)

Rodaram 3 cenários de uma mensagem, com teto baixo a pedido do João: 8 chamadas e 54 mil tokens. O relatório está em `relatorios/2026-12-06T01-09-17-319Z.txt`. O `--prompt` troca só o `system_prompt`. Os textos de agendamento e as notas do catálogo do `07` não entraram nesta rodada.

| Cenário | v2.2 (no ar) | v2.3 |
| --- | --- | --- |
| Unha em gel | Passa para a equipe e fala “com a Thaís” | **Corrigido.** Diz que o espaço é só de bronzeamento e não faz unha, sem passar para a equipe |
| Preço da 360, primeira mensagem | Não pede o nome nem diz que é um espaço de bronzeamento | **Corrigido.** Apresenta-se como Thaís, do espaço de bronzeamento, pergunta o nome, cita os diferenciais e dá os R$ 110,00 |
| Três perguntas juntas | Ok | Ok, sem regressão. Agora diz que a duração varia conforme o fototipo, sem inventar número |

Ajustes menores na v2.3: a frase “queria muito saber o seu nome lindo” se repete entre conversas, e “qual é o seu nome?” veio colado à apresentação. Nada disso impede aplicar o `07`.

## Pontos para decidir

1. Aplicar o `07` (v2.3) em produção antes de 11/12. Isso exige autorização. Antes de aplicar, dá para rodar os mesmos cenários com `--prompt clients/arte_bronze/07_prompt_revisado.sql`.
2. Lembrete: tirar o pedido de confirmação ou ensinar a conversa a reconhecer a confirmação. Se a cliente não puder ir, o caminho já é passar para a equipe.
3. Manutenção da 360: deixar na nota do catálogo e na conversa que os R$ 90,00 valem só até 10/12.
