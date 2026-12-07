-- ARTE BRONZE: raciocínio do revisor (gemini-3.6-flash) no médio (settings.review_thinking_level = 'medium').
-- Pedido do João em 07/12/2026. Antes, sem valor: o revisor usava o padrão do modelo (9 a 22 s por revisão no Gemini
-- real de 07/12, num prazo de 40 s por turno). Só este tenant; nada mais muda. Rollback: 10_revisor_medio_rollback.sql.

begin;

update public.tenant_settings
set settings = settings || jsonb_build_object('review_thinking_level', 'medium')
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  and settings->>'review_model' = 'gemini-3.6-flash'
  and not (settings ? 'review_thinking_level');

do $$
begin
  if not exists (select 1 from public.tenant_settings where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
                 and settings->>'review_thinking_level' = 'medium') then
    raise exception 'ARTE_BRONZE_REVISOR_MEDIO_PRECONDITION';
  end if;
end $$;

commit;
