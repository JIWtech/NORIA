-- Rollback de ai_usage_cost_by_tenant_v1.sql. Apaga o histórico de consumo gravado; exporte ai_cost_daily antes, se precisar.
-- O motor ignora a falta da função, então não precisa ser republicado.
drop view if exists public.ai_cost_monthly;
drop view if exists public.ai_cost_daily;
drop function if exists public.magia_record_ai_usage(uuid, jsonb);
drop table if exists public.ai_model_prices;
drop table if exists public.ai_usage_by_model;
