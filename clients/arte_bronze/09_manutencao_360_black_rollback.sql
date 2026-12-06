-- ARTE BRONZE: desfaz 09_manutencao_360_black.sql (volta a nota antiga da Manutenção Máquina 360).

begin;

do $$
begin
  update public.tenant_service_catalog
  set notes = 'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.', updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' and external_id = 'manutencao_maquina_360'
    and notes = 'Valor da promoção Black, válido até 10/12, para retorno de 3 a 15 dias.';
  if not found then
    raise exception 'ARTE_BRONZE_09_ROLLBACK_PRECONDITION';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
