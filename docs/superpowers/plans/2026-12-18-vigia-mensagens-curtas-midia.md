# Vigia: mensagens curtas, custo em reais e áudio/imagem — plano

> Executar com superpowers:executing-plans, TDD em cada tarefa, um commit por tarefa no `dev`.

**Objetivo:** o vigia fala pouco no grupo, detalha em tópicos só quando pedem, mostra quanto custou em reais e
quanto do orçamento isso comeu, e entende áudio e imagem da equipe.

**Já feito em 18/12 (commits c7ecfa2..b55d19f):** não abre caso para erro que o sistema resolve sozinho (nova
tentativa agendada, atendente assumiu a conversa, tropeço de rede isolado); horários do caso em Brasília; workflow
interno sem versão registrada fica só no log; teste de recuperação que quebrava com a data.

## Restrições

- Sem dependência npm nova; chamadas HTTP com `fetch`, como o resto do vigia.
- Nenhum segredo, telefone ou e-mail no grupo, no log ou no repositório.
- Transcrição de áudio usa uma chave **própria do vigia**, nunca a de um cliente.
- Publicar, produção e WhatsApp real só com autorização do João.

## Fase 1 — Mensagens curtas (prioridade)

**Tarefa 1. Aviso de caso em até 4 linhas.** `lib/relatorio.cjs` `formatarMensagem`:
- Linha 1: `🔎 *Cliente* · quando`.
- Linha 2: o que aconteceu e o efeito para o cliente final, numa frase só (de `sintoma`).
- Linha 3: o próximo passo (`publicar CÓDIGO` / decisão / "não precisa mudar nada" / "preciso de alguém").
- Linha 4: custo (Tarefa 4) e "responda pra saber mais".
- `causa`, `contexto`, `testes` e resumo da correção saem do aviso e ficam para a conversa.
- Teste: toda combinação de tipo e `precisa_humano` gera até 4 linhas e até 400 caracteres. Se o texto passar disso,
  ele é cortado na última frase completa.

**Tarefa 2. Campos curtos no relatório.** `investigador/instrucoes.md` e `validarRelatorio`:
- `sintoma` e `causa` com até 160 caracteres cada.
- Acima disso o validador corta na frase e registra no log; não rejeita, porque a análise já foi paga.

**Tarefa 3. Conversa curta por padrão, tópicos quando pedirem.** `investigador/conversa.md` e `lib/conversa.cjs`:
- Resposta padrão com até 3 linhas.
- Quando pedirem detalhe ("explica", "detalha", "parte técnica"), responder em tópicos com hífen, um assunto por tópico.
- Serviço: resposta acima de 1.200 caracteres é quebrada em mensagens por tópico, nunca no meio de uma frase.
- Avisos fixos (`lib/avisos.cjs`): revisar cada texto para no máximo 2 linhas.

## Fase 2 — Custo em reais e quanto do orçamento foi usado

> **Feito em 18/12:** tarefas 4, 5 e 6. A cotação fica em memória do processo (uma busca por dia, nova tentativa
> em 1 hora se falhar), não no estado. O `stream-json` trouxe o evento de limite no container, com as janelas de 5h
> e de 7 dias; o rodapé mostra as duas.

**Tarefa 4. Reais com cotação do dia.**
- `lib/cotacao.cjs` busca uma vez por dia a PTAX do Banco Central (API pública, sem chave) e guarda no estado.
- Se a busca falhar, usa `NORIA_VIGIA_COTACAO_DOLAR`, com padrão 5,50.
- `formatarReal(usd)` gera algo como `R$ 0,95`.
- Todo texto que hoje diz "Gastei US$ x" passa a dizer `R$ x`.

**Tarefa 5. Porcentagem do orçamento.** Junto ao custo vai a parte do teto diário do vigia que a ação consumiu e
quanto do dia já foi usado. Exemplo: `R$ 0,95 · 4% do teto do dia (usado hoje: 31%)`. Esse valor é confiável e já
existe no estado (`custoDoDia`).

**Tarefa 6 (investigação curta antes de prometer). Porcentagem do plano do Claude.**
- O `claude -p` informa o custo equivalente em dólar, não a parte consumida da assinatura.
- Verificar no container se a saída em `stream-json` traz um evento de limite com a utilização da janela.
- Se trouxer, mostrar `· plano: 12% da janela de 5h`.
- Se não trouxer, ficar só com a Tarefa 5. A rota de uso da conta não é documentada, então não será usada.

## Fase 3 — Áudio e imagem no grupo

**Tarefa 7. Receber mídia.**
- `lib/whatsapp.cjs` passa a reconhecer `audioMessage` e `imageMessage`, além do texto e da legenda.
- O arquivo vem da Evolution por `POST /chat/getBase64FromMediaMessage/{instância}`.
- Limites:
  - até 16 MB;
  - áudio até 5 min;
  - só tipos `audio/*` e `image/*`.
- O arquivo é gravado na pasta da conversa com permissão 600 e apagado quando ela termina.

**Tarefa 8. Imagem.** O caminho do arquivo entra no pedido ao Claude ("Nome mandou uma imagem: <arquivo>"). O
Claude já lê imagem pela ferramenta Read; o settings libera só essa pasta.

**Tarefa 9. Áudio.**
- Transcreve com a API do Gemini (`gemini-flash`, áudio inline), usando a chave `NORIA_VIGIA_GEMINI_KEY`.
- O texto entra como `Nome (áudio): ...`.
- Sem chave configurada, o vigia responde "ainda não consigo ouvir áudio, manda em texto".
- Custo da transcrição soma no teto do dia.

## Fase 4 — Pontos que custam caro hoje

**Tarefa 10. Comandos do investigador no container.**
- O relatório do Salon disse que "os comandos não funcionam neste ambiente". Suspeita: o sandbox (bubblewrap) sem
  namespace de usuário dentro do Docker.
- Confirmar pelos logs do container.
- Se for isso, decidir com o João entre liberar o namespace no serviço e rodar sem o sandbox do sistema, mantendo as
  regras de permissão do settings.
- Enquanto não houver solução, toda investigação paga sem conseguir rodar teste.

**Tarefa 11. Triagem barata antes da investigação cara.** Antes de abrir a investigação com Opus, uma chamada curta
(Haiku, teto de R$ 0,10) separa "transitório/esperado" de "erro real". Só o erro real é investigado.

## Ordem e entrega

1. Fase 1 → 2 → 4 (Tarefa 10 antes da 11) → 3. Cada fase é um deploy próprio, com o tar.gz no Easypanel.
2. Antes de cada deploy:
   - suíte do vigia inteira verde;
   - `git diff --check` limpo;
   - README atualizado com as variáveis novas (`NORIA_VIGIA_COTACAO_DOLAR`, `NORIA_VIGIA_GEMINI_KEY`).
3. Rollback: subir o tar.gz anterior (fica na Área de Trabalho com o commit no nome).
