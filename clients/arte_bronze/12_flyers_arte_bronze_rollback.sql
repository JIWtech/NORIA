-- Rollback de 12_flyers_arte_bronze.sql para Arte Bronze (aplicada em produção em 09/12/2026).
-- Restaura o estado imediatamente anterior guardado em arte_bronze_v26_rollback.

begin;

do $$
declare
  v_settings jsonb;
  v_rb jsonb;
  v_restored jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v2_6_flyers'
     or not (v_settings ? 'arte_bronze_v26_rollback') then
    raise exception 'ARTE_BRONZE_V26_ROLLBACK_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  v_rb := v_settings->'arte_bronze_v26_rollback';

  v_restored := (v_settings - 'arte_bronze_v26_rollback') || jsonb_build_object(
    'system_prompt', v_rb->'system_prompt',
    'prompt_revision', v_rb->'prompt_revision',
    'payment', v_rb->'payment'
  );

  if coalesce((v_rb->>'had_flyers')::boolean, false) then
    v_restored := v_restored || jsonb_build_object('flyers', v_rb->'flyers');
  else
    v_restored := v_restored - 'flyers';
  end if;

  update public.tenant_settings
  set settings = v_restored,
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
