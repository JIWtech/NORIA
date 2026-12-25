'use strict';
// Inventário dos testes do motor e do banco. Todo scripts/test_*.cjs está aqui: roda no release
// (validate_noria_release.cjs) ou fica fora com o motivo. test_release_test_inventory.cjs confere.
// A lista de exceções só deve encolher: ao corrigir ou triar um teste, mova-o para o release.

// Nomes curtos: scripts/test_<nome>.cjs.
const names = ['turn_transient_failures', 'genesis_service_authority', 'catalog_presentation_policy',
  'genesis_dialogue_recovery', 'sales_follow_up', 'genesis_sale_year_semantics', 'genesis_purchase_brand_authority',
  'genesis_commercial_policy_contract', 'genesis_deposit_ext_core', 'noria_build_idempotency', 'service_price_evidence',
  'genesis_identity_cache', 'human_services_handoff', 'handoff_three_scenarios',
  'noria_extension_semantics', 'noria_engine_subworkflow', 'noria_tenant_extension', 'noria_nubia_route',
  'nubia_extension_v2', 'noria_services_pipeline', 'booking_authorization', 'noria_primary_dialogue',
  'core_commercial_boundary', 'primary_response_boundary', 'core_unavailable_media', 'noria_document_identity',
  'sales_followup_database_policy', 'core_ext_contract_guards', 'semantic_courtesy', 'ad_vehicle_and_repeated_question', 'audio_batch_limit', 'media_notice', 'ad_inventory_candidates', 'observability_diagnostics', 'genesis_sale_mileage', 'follow_up_closure', 'ingress_landline_commercial', 'technical_hold_handoff', 'pending_conversation_fixes', 'semantic_contact_ignore_rpc', 'post_release_incidents', 'select_core_burst', 'ad_referral_multiline', 'ad_vehicle_presumed', 'stale_message_guard', 'ingress_rejection_log', 'ingress_replay_and_retry','appointment_request_core', 'appointment_request_commands', 'confirm_payment_core', 'salon_multi_request', 'manual_reply_sender',
  'release_test_inventory', 'genesis_financing_silence', 'p0_financing_contract', 'noria_financing_collection'];

const additional = ['scripts/test_business_hours_p3.cjs', 'scripts/test_claim_pin_interruption.cjs',
  'scripts/test_engine_assignment_origin.cjs', 'scripts/test_turn_control_engine_origin.cjs',
  'scripts/test_noria_retail.cjs', 'scripts/test_retail_pipeline_core.cjs', 'scripts/test_pipeline_contact_guard.cjs', 'scripts/test_admin_close_stale_turn_reviews.cjs',
  'scripts/test_retail_routing.cjs', 'scripts/test_retail_region.cjs', 'scripts/test_joyeria_extension.cjs',
  'scripts/audit_anti_hardcode.cjs', 'scripts/test_audit_anti_hardcode.cjs',
  'scripts/test_build_noria_workflows.cjs', 'scripts/test_noria_handoff_announcement.cjs',
  'scripts/test_noria_photo_promise.cjs', 'scripts/test_prompt_backups_archive_sql.cjs',
  'scripts/test_shared_tenant_identity.cjs', 'scripts/test_shared_text_jid.cjs', 'scripts/test_shared_regions.cjs', 'scripts/test_gemini_billing_diagnostic.cjs', 'scripts/test_gemini_usage_cost.cjs',
  'scripts/test_gemini_key_per_tenant.cjs', 'clients/wesley_automoveis/test_onboarding.cjs',
  'scripts/test_generic_approved_service_contract.cjs', 'scripts/test_nubia_previous_service.cjs',
  'scripts/test_salon_reschedule_invite.cjs', 'scripts/test_human_request_tenant_names.cjs',
  'scripts/test_whatsapp_normalize_entry.cjs', 'scripts/test_channel_instance_isolation_database.cjs',
  'n8n/sources/salon/conversation_adapter.test.cjs', 'n8n/sources/salon/conversation_route.test.cjs',
  'clients/ic_saloon/price_relay.test.cjs', 'clients/ic_saloon/price_relay_queue.test.cjs',
  // Triagem de 03/12/2026: estavam fora do runner, rodam offline e passam.
  'scripts/test_action_tag_detection.cjs', 'scripts/test_appointment_capacity.cjs',
  'scripts/test_appointment_outcomes.cjs', 'scripts/test_appointment_request.cjs', 'scripts/test_appointment_request_per_recipient_sql.cjs',
  'scripts/test_catalog_presentation_proof.cjs', 'scripts/test_channel_media_operator_upload.cjs', 'scripts/test_contact_exclusions_database.cjs',
  'scripts/test_core_instance_match.cjs', 'scripts/test_dialogue_audit_business_claims.cjs', 'scripts/test_fase2_boundary_proposal.cjs',
  'scripts/test_follow_up_access.cjs', 'scripts/test_genesis_cnh_name_trade.cjs', 'scripts/test_genesis_conversation_close.cjs',
  'scripts/test_genesis_declared_deposit.cjs', 'scripts/test_genesis_follow_up_dashboard.cjs',
  'scripts/test_genesis_name_audit_flow.cjs', 'scripts/test_handoff_business_hours.cjs', 'scripts/test_ic_salon_prompt_v5_proposal.cjs',
  'scripts/test_ic_salon_prompt_v6_proposal.cjs', 'scripts/test_ic_salon_prompt_v7_proposal.cjs', 'scripts/test_inventory_snapshot_age.cjs',
  'scripts/test_kanban_column_presentation.cjs', 'scripts/test_nb_bronze_prompt_v12_proposal.cjs', 'scripts/test_noria_audit_connectors.cjs',
  'scripts/test_noria_last_photo_context.cjs', 'scripts/test_noria_semantic_tolerance.cjs',
  'scripts/test_nubia_brand.cjs', 'scripts/test_prompt_contract_patch.cjs',
  'scripts/test_rharo_equivalencia.cjs', 'scripts/test_sales_amount_semantics.cjs', 'scripts/test_sales_database.cjs',
  'scripts/test_sales_financing_qualification.cjs', 'scripts/test_salon_prompt_v13_sql.cjs', 'scripts/test_salon_prompt_v14_sql.cjs',
  'scripts/test_salon_prompt_v15_sql.cjs', 'scripts/test_salon_prompt_v17_sql.cjs', 'scripts/test_salon_alinhamento_regras.cjs',
  'scripts/test_salon_slot_proposal_semantics.cjs',
  'scripts/test_salon_templates_sql.cjs', 'scripts/test_slot_proposal_sql.cjs', 'scripts/test_stale_turn_terminal_evidence.cjs',
  'scripts/test_storage_tenant_scope.cjs', 'scripts/test_turn_control_fromme.cjs', 'scripts/test_turn_fail_provider_rejected.cjs',
  'scripts/test_turn_suppression_status_performance.cjs',
  'scripts/test_whatsapp_turn_queue.cjs',
  // Triagem de 07/12/2026: criados entre 04 e 07/12 fora do runner; rodam offline e passam.
  'scripts/test_appointment_messages_dispatch.cjs', 'scripts/test_appointment_messages_sql.cjs',
  'scripts/test_arte_bronze_appointment_messages.cjs', 'scripts/test_arte_bronze_fim_black_sql.cjs',
  'scripts/test_arte_bronze_flyers_sql.cjs', 'scripts/test_arte_bronze_flyers_confirmacao_sql.cjs',
  'scripts/test_arte_bronze_flyer_novo_sql.cjs', 'scripts/test_arte_bronze_tom_thais_sql.cjs',
  'scripts/test_arte_bronze_promocao_com_flyer_sql.cjs',
  'scripts/test_arte_bronze_video_combo_sql.cjs',
  'scripts/test_kanban_flow_commands.cjs', 'scripts/test_salon_prompt_v21_sql.cjs',
  'scripts/test_salon_prompt_v22_sql.cjs', 'scripts/test_prompt_sql.cjs',
  'scripts/test_conversation_latest_events_light_sql.cjs', 'scripts/test_indices_de_mensagens_sql.cjs',
  // Corrigidos em 24/12/2026: estavam vermelhos por fixarem contrato antigo.
  'scripts/test_all_7_fixes.cjs', 'scripts/test_genesis_fixes.cjs', 'scripts/test_genesis_rejected_brand.cjs',
  'scripts/test_noria_contextual_reply.cjs', 'scripts/test_genesis_instructions_single_source.cjs',
  'scripts/test_sales_tenant_sql_proposals.cjs', 'scripts/test_no_conversational_regex_nubia_salon.cjs',
  // Triagem de 24/12/2026: constavam como "Gemini" ou "rede", mas passam com a rede bloqueada e sem chaves.
  'scripts/test_broadcast_worker.cjs', 'scripts/test_cancel_appointment_ai.cjs', 'scripts/test_cancel_appointment_echo.cjs',
  'scripts/test_capture_manual_echo.cjs', 'scripts/test_export_fixes_salon_nubia.cjs', 'scripts/test_manual_reply_attachment.cjs',
  'scripts/test_noria_ignore_reactions.cjs', 'scripts/test_product_catalog_load.cjs', 'scripts/test_salon_calendario_e_revisor.cjs',
  'scripts/test_salon_holiday_hours.cjs', 'scripts/test_salon_slot_proposal_router.cjs', 'scripts/test_sync_contact_lid.cjs',
  'scripts/test_whatsapp_avatar_refresh.cjs', 'scripts/test_whatsapp_connection_commands.cjs', 'scripts/test_whatsapp_media.cjs',
  'scripts/test_whatsapp_media_atomic_confirmation.cjs', 'scripts/test_whatsapp_media_ingestion.cjs',
  'scripts/lib/publicacao_n8n.test.cjs', 'clients/joyeria/catalogo_pdf/gerar_carga_catalogo.test.cjs',
  'clients/joyeria/configuracao/configuracao.test.cjs',
  'scripts/test_banco_permissoes_e_contatos.cjs', 'scripts/test_limpar_midias_antigas.cjs',
  // Atualizados em 24/12/2026. Os casos de regra antiga aparecem como "todo", com o motivo (lib/casos_pendentes.cjs).
  'scripts/test_genesis_p0_trade_in.cjs', 'scripts/test_joao_victor_incident_repro.cjs',
  'scripts/test_out_of_hours_and_silence.cjs', 'scripts/test_p0_final_audit.cjs',
  'scripts/test_raphael_financing_p0_repro.cjs', 'scripts/test_whatsapp_core.cjs', 'scripts/test_whatsapp_sales.cjs'];

const GEMINI = 'chama o Gemini real (pago): rodar só sob demanda, um cenário por vez';
const NETWORK = 'consulta a rede ou o Supabase real: falha com a rede bloqueada (24/12)';
const BROWSER = 'exige o Playwright, que não é dependência do projeto';

const outsideRelease = Object.fromEntries([
  ...['ad_campaign_turn', 'live_gemini_p0']
    .map(name => [name, GEMINI]),
  ...['genesis_images_integration', 'p0_catalog_hotfix', 'p0_v2_1_28_ledger_integration']
    .map(name => [name, NETWORK]),
  ...['panel_loading_ui', 'sales_ui']
    .map(name => [name, BROWSER]),
].map(([name, reason]) => [`scripts/test_${name}.cjs`, reason]));

// Leem n8n/workflows/*.json, que fica fora do git. No GitHub não há esses arquivos; na publicação eles são obrigatórios.
const needsExports = new Set(['turn_transient_failures', 'catalog_presentation_policy', 'genesis_service_authority',
  'genesis_dialogue_recovery', 'noria_engine_subworkflow', 'human_services_handoff', 'noria_build_idempotency',
  'noria_nubia_route', 'primary_response_boundary', 'post_release_incidents', 'select_core_burst', 'stale_message_guard',
  'appointment_request_commands', 'manual_reply_sender', 'build_noria_workflows', 'salon_reschedule_invite',
  'noria_services_pipeline', 'genesis_name_audit_flow', 'cancel_appointment_ai', 'export_fixes_salon_nubia',
  'noria_ignore_reactions', 'salon_slot_proposal_router', 'whatsapp_media', 'whatsapp_media_atomic_confirmation',
  'whatsapp_media_ingestion'].map(name => `scripts/test_${name}.cjs`));

function releaseFiles({ exports: withExports = true } = {}) {
  const files = [...names.map(name => `scripts/test_${name}.cjs`), ...additional];
  return withExports ? files : files.filter(file => !needsExports.has(file));
}

module.exports = { names, additional, outsideRelease, needsExports, releaseFiles };
