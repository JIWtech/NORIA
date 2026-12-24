# Gênesis Automóveis

> **Parado desde 24/12/2026, por decisão do João: o cliente não quer assinar.** Não publicar, aplicar SQL nem testar no Gemini até ele retomar.
>
> - **Pronto nas fontes, sem publicar:** correções da EXT (recusa de marca repetida, regras de tom só no prompt).
> - **Proposta não aplicada:** [`19_proposta_alinhamento_prompt.sql`](19_proposta_alinhamento_prompt.sql).
> - **Ao retomar:** atualizar o estoque, testar no Gemini e colocar a EXT e a proposta 19 no ar juntas. Parte das regras saiu da EXT e ficou só no prompt.
> - **Publicação do CORE:** o motor é compartilhado; antes de publicar para outros clientes, confira se ele continua compatível com a EXT da Gênesis que está no ar.

O tenant `wesley_automoveis` usa a instância WhatsApp `wesley-carros`. A [EXT Gênesis](../../n8n/sources/genesis_extension.js) trata vendas, compras, trocas, financiamento e catálogo. O [CORE compartilhado](../../n8n/sources/noria_core.js) processa o turno e consome a decisão comercial estruturada. O Supabase guarda as configurações e os dados do tenant.

## Referências

- [Prompt de alinhamento do contrato comercial](prompts/system_prompt_v14_25_contract_alignment.md)
- [Configuração de vendas](sales.json)
- [Consultas de diagnóstico da qualificação](18_diagnostico_qualificacao.sql)
- [Exports do CORE e da EXT Gênesis](../../n8n/workflows/)
- [Gerador dos workflows](../../scripts/build_noria_workflows.cjs)

O [passo a passo da ativação original](PASSO_A_PASSO.md) registra a implantação de `sales_v1`. Para intervenções, confira o workflow ativo e a configuração vigente do tenant antes de reaplicar instruções da ativação inicial.
