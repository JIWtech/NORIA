-- ARTE BRONZE: revisor passa do gemini-3.6-flash para o gemini-3.5-flash-lite (settings.review_model).
-- Pedido do João em 18/12/2026, pelo custo: o revisor era 82% do gasto da loja com o Gemini. O gemini-3.5-flash não serve:
-- o Google o redireciona para o 3.6. No simulador, o Flash-Lite barrou os mesmos 13 rascunhos errados que o 3.6.
-- O raciocínio segue no médio. As reescritas pedidas pelo revisor também passam para este modelo. Só este tenant.
-- Rollback: 23_revisor_flash_lite_rollback.sql.

begin;

update public.tenant_settings
set settings = settings || jsonb_build_object('review_model', 'gemini-3.5-flash-lite')
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  and settings->>'review_model' = 'gemini-3.6-flash'
  and settings->>'review_thinking_level' = 'medium';

do $$
begin
  if not exists (select 1 from public.tenant_settings where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
                 and settings->>'review_model' = 'gemini-3.5-flash-lite'
                 and settings->>'review_thinking_level' = 'medium') then
    raise exception 'ARTE_BRONZE_REVISOR_FLASH_LITE_PRECONDITION';
  end if;
end $$;

commit;
