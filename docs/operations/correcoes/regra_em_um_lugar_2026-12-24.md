# Regra em um lugar só: workflows × prompts (24/12/2026)

Revisão de todos os workflows que movimentam mensagens, comparados com os prompts no ar. Objetivo: tirar duplicações, código legado e contradições que atrapalham a resposta da IA.

**Estado:** as correções estão nas fontes, no `dev`. **Nenhum workflow foi publicado.** No Supabase, só as mudanças de horário e da tabela (seção 3) foram aplicadas.

## 1. Onde cada regra fica

| O quê | Onde |
| --- | --- |
| Fato, número, horário, preço, texto de recibo | Supabase (cadastro do tenant) |
| Decisão comercial | EXT do tenant (nos salões, o workflow próprio) |
| Tom e condução da conversa | Prompt do tenant |
| O que vale para todos | Motor |
| Trava que confere a resposta | Motor, lendo a mesma fonte da regra |

## 2. O que mudou nas fontes

- **Salões:** o revisor e a reescrita seguem as regras do salão em vez de repetir uma cópia delas. O redator recebe horário, horários extras e datas especiais dos próximos 14 dias direto do cadastro.
- **Preço nos salões:** "E a express?" logo depois de uma pergunta de preço conta como pedido de preço (erro que já existe no ar: a cliente ia para a equipe). Quando ninguém perguntou preço, a reescrita manda tirar todo valor, e a segunda tentativa recebe o motivo da reprovação.
- **NB Bronze:** a EXT deixa de repetir políticas nos blocos de serviço.
- **Motor compartilhado:** trava contra laço, datas especiais no horário e tom fixo da NORIA removido.
- **Roteador:** campanhas param à noite; nova tentativa de follow-up; os nós saem da fonte pelo gerador.
- **Legado:** 54 arquivos sem uso apagados. Continuam no histórico do Git.

## 3. Aplicado no Supabase em 24/12, com autorização

| Cliente | Arquivos | Efeito |
| --- | --- | --- |
| NB Bronze | `13`, `14` | Fecha 25 e 26/12; abre aos domingos, das 8h às 11h |
| I&C Salon | `32`, `33` | Abre 25/12 e 01/01, das 9h às 18h |
| Arte Bronze | `24`, `25` | Abre todos os dias no fim de ano; tabela de preços vale até 31/01/2027 |

Cada arquivo tem o rollback ao lado, com o sufixo `_rollback.sql`.

## 4. Propostas não aplicadas

| Arquivo | Situação |
| --- | --- |
| Arte Bronze `26` (prompt v3.9.3) | **Reprovada no Gemini. Não aplicar** |
| I&C `34` (prompt v23) | Respondeu certo nos casos testados. Só depois de publicar o motor do salão |
| I&C `31`, Rharo `04` | Sem teste próprio no Gemini |
| NB Bronze `08` (prompt v12), `12`, `15` | Sem teste no Gemini. A `08` só depois de publicar EXT e CORE |
| Joyería `proposta_horario`, `proposta_follow_up_numeracao` | Sem teste no Gemini |
| Gênesis `19` | Parada, junto com a EXT |

## 5. Validação

- Suíte de release, em quatro partes: 1.550 passam, 0 falham, 11 pulados. Painel (`npm test`): 1.162 passam, 0 falham.
- `test_genesis_p0_trade_in`, `test_joao_victor_incident_repro` e `test_p0_catalog_hotfix` ficam fora da suíte de release e já falhavam no commit `1589c84`.
- CORE novo com a EXT da Gênesis que está no ar: só falham 9 testes que cobrem o comportamento novo da própria EXT.

Gemini real, motor novo, no máximo 3 mensagens por problema:

| Cliente | Caso | Resultado |
| --- | --- | --- |
| Arte Bronze | "Quanto tá a 360?" e "E a express?" | Certo, R$ 130 e R$ 65. A segunda usou 9 chamadas |
| Arte Bronze | Natal e domingo, prompt no ar | Certo |
| Arte Bronze | Natal e domingo, prompt v3.9.3 | **Errado**: só a saudação |
| Arte Bronze | 21h do dia 26, prompt no ar | Pede o nome sem avisar do acréscimo |
| Arte Bronze | 21h do dia 26 até o recibo, prompt v3.9.3 | Certo: o recibo informa os R$ 10 |
| Arte Bronze | Só montar o biquíni, prompt v3.9.3 | Certo, passa para a equipe |
| I&C | Dia 25 e segunda, prompts no ar e v23 | Certo. Com o v23, 6 chamadas |
| I&C | Reclamação de demora; "Oi" | Certo |
| I&C | "Me explica como funciona a progressiva?", prompt no ar | **Foi para a equipe em 2 testes.** Corrigido depois e coberto só por teste local |
| I&C | A mesma pergunta, prompt v23 | Certo |
| NB Bronze | Preço e sinal; homem; duas pessoas; remarcação | Certo |
| Joyería | Cliente indignado; brinco de prata | Certo, passa para a equipe sem oferecer produto |

### Limitações

- A correção da progressiva não voltou ao Gemini, porque o limite de 3 mensagens acabou.
- Uma mensagem por caso não mede a variação do modelo.
- A NORIA não tem simulador: nada dela foi testado com o Gemini.
- Mensagens do painel (confirmar, recusar, propor, cancelar) só têm teste local.

### Segunda rodada de limpeza (24/12)

- **Modelo de mensagem do agendamento:** havia três cópias (dois motores e roteador) e a do roteador estava atrasada. A confirmação enviada pelo painel dizia "Mechas" onde o recibo da IA dizia "Avaliação de Mechas". Agora é o módulo `appointment_template`. No ar, o erro continua até publicar o nó `Executar Comando1` do roteador.
- **Motores:** `groundingIsFullName`, `bookingServiceNamesRule` e `turnAdContext` têm uma fonte só. O texto `pending_confirmation_message`, que ninguém lia (conferido no repositório e nas funções e views do banco), deixou de ser gravado no evento.
- **Painel:** saíram o `TenantOnboardingWizard` e o `promptFactory`, que nenhuma tela usava, 8 imagens (cerca de 1,9 MB) e funções sem uso ou repetidas. Os testes de comportamento vivo passaram a chamar a função que a tela usa.
- **Validação:** release com 1.549 aprovados, 0 falhas e 11 pulados; painel com 1.146 aprovados e 0 falhas; compilação do painel OK; página inicial e tela de acesso abrem sem erro no console. As telas internas, que pedem login, não foram abertas. Sem chamada ao Gemini: nenhum texto de prompt mudou.
- **Ficou para depois:** cerca de 2.970 linhas de CSS que parecem sem uso (estimativa; exige conferir tela por tela).
- **Diagnósticos antigos:** com autorização do João, saíram os 21 arquivos versionados de `scratch/` e 5 scripts manuais de `scripts/` (`dry_run_*`, `reconcile_pending_whatsapp_media_dry_run.sql` e `cache_catalog_media.cjs`). Continuam no histórico do Git.

### Terceira rodada: prompts no ar × motores × banco (24/12)

Tamanho do prompt no ar, em caracteres: Gênesis 19.169; Arte Bronze 13.501; Rharo 12.746; I&C 9.372; Joyería 9.131; NB Bronze 7.533; Royal 4.135; NORIA 2.101. O motor soma as próprias regras e o catálogo a cada chamada (cerca de 16 mil na Arte Bronze e na I&C).

**Corrigido na fonte, falta publicar**

- **NB Bronze:** os cuidados depois do Bronze a Jato e o preparo do Bronze de Sol estavam cadastrados, mas não chegavam à IA. Agora vão como fato, só para o serviço perguntado.

**Propostas prontas, não aplicadas** (todas com rollback e testadas em banco de memória; os textos passaram no Gemini real, veja abaixo)

- **Joyería, prompt** (`proposta_prompt_sem_conflito_motor.sql`): em troca e reclamação o prompt mandava perguntar, mas a extensão passa para a equipe na hora; e a IA oferecia ver uma agenda que não enxerga. Aplicar depois de `proposta_horario.sql`, que confere o prompt atual.
- **Joyería, follow-up** (`proposta_follow_up_numeracao.sql`, ampliada para os três passos): saem numeração e "mais escolhidas pelos casais".
- **NORIA** (`clients/noria/02_proposta_prompt_catalogo_e_equipe.sql`): o prompt passa a aceitar o catálogo, e o pedido de atendente fica em um lugar só.
- **Cópias antigas de prompt** (`supabase/migrations_pending_review/arquivar_copias_antigas_de_prompt.sql`): são 89% da configuração da Arte Bronze, 88% da I&C e 81% do Rharo. Não chegam ao Gemini. Vão para `audit_logs`, e a mais recente de cada um fica. Um rollback antigo de prompt exige desfazer o arquivamento antes.

**Repetições mantidas:** a Arte Bronze repete no prompt a regra da vaga, a montagem do biquíni e o vídeo do Combo. A versão enxuta (26) foi reprovada no Gemini; cortar um trecho por vez, com teste.

**Depende de resposta do responsável**

- NB Bronze: o texto de regras aceita cartão presencial, mas o cadastro só tem Pix, link de cartão e dinheiro presencial. Segunda 17h30 e sexta 17h, com 90 minutos, passam das 18h.
- I&C: Carnaval (09/02/2027) e Sexta-feira Santa (26/03/2027) não estão no cadastro. Definir antes da proposta 34.
- NORIA: falta o horário real da equipe; hoje consta sempre aberto.

**Rharo (só teste):** aplicar a proposta 04 antes de publicar o motor, que passa a usar a coluna de horário, hoje copiada da I&C.

**Validação:** release com 1.557 aprovados, 0 falhas e 11 pulados. Sem publicação nem escrita no banco.

**Textos novos no Gemini real** (no máximo 3 mensagens por problema)

| Cliente | Caso | Resultado |
| --- | --- | --- |
| Joyería | Troca de aliança apertada | Certo: acolhe e passa para a equipe, sem perguntar |
| Joyería | Visita ao showroom | Na primeira, perguntou se podia ver um horário já passando para a equipe. Texto ajustado; na segunda, certo |
| Joyería | Atendimento em casa | Certo: pede só bairro e cidade |
| Joyería | Follow-up de 3h, 24h e 15 dias | Certo: sem numeração nem "mais escolhidas" |
| NORIA | Recursos, atendente e preço | Certo. Chamada direta ao modelo, sem o caminho completo do workflow |

Uma primeira rodada da Joyería foi descartada: o simulador aceitou um SQL sem marcador e usou o arquivo inteiro como prompt. Agora ele recusa com `SIM_PROMPT_SQL_INVALIDO`.

## 6. Publicação (só com autorização explícita)

1. Salões (Arte Bronze, I&C, Rharo): nó `CORE | Motor conversacional`. Leva junto a chave do Gemini por cliente, pendente em [publicacao_correcoes_ia_2026-12-21.md](../publicacao_correcoes_ia_2026-12-21.md).
2. NB Bronze: `EXT | Serviços Núbia v2` e, em seguida, o motor compartilhado.
3. Roteador: 10 nós.
4. Propostas SQL aprovadas, uma por vez.

A EXT da Gênesis não entra.

**Rollback dos salões**, pela versão ativa hoje:

| Workflow | ID | Versão |
| --- | --- | --- |
| Arte Bronze | `s8PSiFqzw3mMfrjG` | `d6c7d4f9-0602-41f8-bd8c-6185bf1891dc` |
| I&C Salon | `yxdKP0PeskDMUFSo` | `223c8753-81d3-49e0-a7ec-0bba1b1bba6e` |
| Rharo | `dH6kDxJtiAIKjK0r` | `f4154ed8-d632-4025-a6f4-60d23a8d2288` |

Para o motor compartilhado, o roteador e a NB Bronze, anote a versão ativa no `check` antes do `apply`. O `apply` grava um backup em `.local/deploy_backups`.
