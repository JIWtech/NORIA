# Alinhamento das regras do redator — I&C Salon e Rharo (04/12/2026)

O texto que o redator recebe tem três camadas, e a mesma regra aparecia em duas ou três delas, às vezes com
sentidos diferentes:

1. **Prompt do tenant** (`tenant_settings.settings.system_prompt`): I&C Salon v18, Rharo v19.
2. **Motor do salão** (`clients/ic_saloon/salon_engine.js`, `callGemini`): o motor é próprio do perfil salão, usado só
   pelo I&C Salon e pelo Rharo. O `noria_core.js` não entra nesses dois workflows.
3. **Adaptador** (`clients/ic_saloon/conversation_adapter.cjs`, `buildContext`): é acrescentado ao fim da instrução em
   todo turno.

O revisor recebe só o prompt (`salon_rules`) e os dados, sem o motor e sem o adaptador. Por isso, a política que ele
confere precisa estar no prompt.

## Dono de cada regra

| Camada | É dona de | Não repete |
| --- | --- | --- |
| Prompt | Persona, tom, política comercial (preço, cartão, não oferecidos, química, sinal após falta) e casos de passagem para a equipe, com o conteúdo do aviso | Protocolo de tag, datas, agenda, destinatário |
| Motor | Protocolo genérico: tags e campos, datas e dias da semana, agenda (não vê vaga), destinatário e vocativo, uma pergunta por vez, preço só a pedido, catálogo como fonte, expediente ao passar | Casos de passagem e textos comerciais |
| Adaptador | Dados do contato e as guardas que o código confere: evidência de nome, devolver só a tag, reservas, histórico, faltas, convites, serviço ambíguo em preço | Tudo o que o prompt ou o motor já dizem |

## Duplicações removidas

| Regra | Estava em | Fica em |
| --- | --- | --- |
| Não vê a agenda, não sugere vaga ou turno livre | prompt, motor (×3), adaptador | motor (regra do pedido) |
| Preço só a pedido; oferta, lista e marcar não são pedido | prompt, motor, adaptador | motor |
| Não citar duração sem pedido | prompt, motor, adaptador | motor |
| Uma pergunta por vez, reaproveitar dados | prompt, motor | motor |
| Nome de perfil e de reserva não comprova identidade; vocativo | prompt, motor, adaptador | motor |
| Novo serviço sem destinatário com pedido de terceiro | prompt, motor, adaptador | motor |
| Correção do destinatário | prompt, motor | motor |
| Nome do perfil (dado) | motor, adaptador | motor |
| Registro só com a tag, sem resumo; recibo é do sistema | prompt, motor, adaptador (×3) | motor (formato) e adaptador (só a tag, fora do reparo) |
| Opcionais não atrasam o registro; primeira vez | prompt, motor | motor |
| Desistência de pedido pendente com a tag | prompt, motor, adaptador (×2) | motor |
| Dia da semana sem data | prompt, motor (×2) | motor (uma linha) |
| Expediente no aviso de passagem | prompt, motor | motor |
| Catálogo como fonte; não inventar benefício | prompt, motor | motor |
| Lista completa pela tag | prompt, motor | motor |
| Tratamento neutro (com exemplos) | prompt, `tone`, adaptador (×2) | prompt |
| Dúvida avulsa: responda e encerre; não retomar coleta | prompt, adaptador | prompt |
| Faixa de horário pede hora exata | prompt, adaptador | prompt |
| Casos e conteúdo da passagem para a equipe | prompt, adaptador | prompt |
| Sinal após falta (política) | prompt, adaptador, `payment.deposit_rule` | prompt; o adaptador só informa quem faltou |
| Resposta visível junto da passagem | motor, adaptador | motor |
| `tone` repetindo a persona | motor (injeta `settings.tone`) | prompt |

## Conflitos resolvidos

1. **Fato ausente:** o prompt pedia que a pessoa insistisse antes da passagem, mas o adaptador e o revisor passavam
   já (regra de 03/12). No v19, passa quando a resposta deixa algo para a equipe confirmar.
2. **Alterar pedido enviado:** o motor oferecia ATUALIZAR_PEDIDO, enquanto o prompt manda para a equipe. O motor agora
   só usa ATUALIZAR_PEDIDO se as instruções do salão permitirem. O prompt continua mandando para a equipe.
3. **Sinal após falta:** `deposit_rule` fala em "desmarcação em cima da hora", que o sistema não registra. A política
   fica no prompt, que fala só de falta, e o adaptador deixa de copiar `deposit_rule`.
4. **"50% via Pix" no código:** a reescrita do adaptador tinha o percentual fixo. Agora remete à regra do salão.
5. **Dia da semana:** havia duas formulações no motor e uma no prompt. Agora é uma linha, no motor.

## Ordem de implantação

O motor e o adaptador alinhados contam com o prompt v19 (I&C Salon) e o v20 (Rharo): várias regras saíram do código
porque passaram para o prompt. Publique os dois workflows e aplique as duas propostas juntos. Antes disso, nada muda em
produção.

## Resultados

Pendente: preenchido após as regressões e o teste com o Gemini real.

## Rollback

- Código: reverter os commits deste alinhamento no `dev` e reconstruir os workflows.
- Prompts: cada proposta tem o `_rollback.sql` correspondente, que restaura o prompt anterior se o aplicado não mudou.
