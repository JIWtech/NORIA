#!/usr/bin/env node
'use strict';
// Monta o SQL que troca o prompt de um cliente (ou desfaz a troca) a partir do arquivo de texto do prompt, para o texto
// existir em um lugar só. Só imprime: não acessa o banco. Aplicar em produção exige autorização explícita do responsável.
//
// Uso: node scripts/prompt_sql.cjs <slug> [--desfazer]
//
// O SQL só age se o prompt no ar for o conferido (MD5) e se o texto gravado for igual ao do arquivo (MD5). O prompt anterior
// fica em settings.prompt_rollback, uma cópia só, e é dele que sai o desfazer.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const TROCAS = {
  arte_bronze: { id: 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', arquivo: 'arte_bronze/prompts/system_prompt_v4_0.txt',
    revisao: 'arte_bronze_recepcao_v4_0_enxuto', noAr: 'ce2d849a355c9eaf31dc11cb7a9a50f6' },
  ic_salon: { id: '76aff8a0-0466-42b9-a80d-db186ff3d8bd', arquivo: 'ic_saloon/prompts/system_prompt_v24.txt',
    revisao: 'ic_salon_recepcao_v24_enxuto', noAr: '648135f4c39c06bcea3411de93a57551' },
  // A Joyería não usa prompt_revision; continua sem.
  joyeria: { id: '1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74', arquivo: 'joyeria/prompts/system_prompt_v4.txt',
    revisao: null, noAr: '1cdb0d4d6d26958c93f02a249fbbae2b' },
  rharo: { id: 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', arquivo: 'rharo/prompts/system_prompt_v28.txt',
    revisao: 'rharo_recepcao_v28_enxuto', noAr: '324101cd8b6c9367c2246e3239f06011' },
};

const md5 = texto => crypto.createHash('md5').update(texto, 'utf8').digest('hex');

function trocaDe(slug) {
  if (!Object.hasOwn(TROCAS, slug)) throw new Error('PROMPT_SQL_CLIENTE_DESCONHECIDO: ' + slug);
  return TROCAS[slug];
}

function lerPrompt(slug) {
  const texto = fs.readFileSync(path.join(__dirname, '../clients', trocaDe(slug).arquivo), 'utf8').replace(/\r\n/g, '\n').trimEnd();
  if (!texto || texto.includes('$prompt$')) throw new Error('PROMPT_SQL_TEXTO_INVALIDO: ' + slug);
  return texto;
}

function sqlAplicar(slug) {
  const { id, revisao, noAr } = trocaDe(slug);
  const prompt = lerPrompt(slug);
  return `begin;
do $troca$
declare
  v_settings jsonb;
  v_novo constant text := replace($prompt$${prompt}$prompt$, chr(13), '');
begin
  if md5(v_novo) <> '${md5(prompt)}' then raise exception 'PROMPT_TEXTO_DIVERGENTE'; end if;
  select settings into v_settings from public.tenant_settings where tenant_id = '${id}' for update;
  if not found then raise exception 'PROMPT_CLIENTE_NAO_ENCONTRADO'; end if;
  if v_settings->>'system_prompt' = v_novo then return; end if;
  if md5(v_settings->>'system_prompt') is distinct from '${noAr}' then raise exception 'PROMPT_NO_AR_MUDOU'; end if;
  update public.tenant_settings
  set settings = v_settings || jsonb_build_object('system_prompt', v_novo${revisao ? `, 'prompt_revision', '${revisao}'` : ''},
        'prompt_rollback', jsonb_build_object('system_prompt', v_settings->'system_prompt', 'prompt_revision', v_settings->'prompt_revision')),
      updated_at = now()
  where tenant_id = '${id}';
end
$troca$;
commit;
`;
}

function sqlDesfazer(slug) {
  const { id, noAr } = trocaDe(slug);
  return `begin;
do $troca$
declare
  v_settings jsonb;
  v_anterior jsonb;
begin
  select settings into v_settings from public.tenant_settings where tenant_id = '${id}' for update;
  if not found then raise exception 'PROMPT_CLIENTE_NAO_ENCONTRADO'; end if;
  if md5(v_settings->>'system_prompt') = '${noAr}' then return; end if;
  v_anterior := v_settings->'prompt_rollback';
  if md5(v_settings->>'system_prompt') is distinct from '${md5(lerPrompt(slug))}'
    or md5(v_anterior->>'system_prompt') is distinct from '${noAr}' then
    raise exception 'PROMPT_DESFAZER_ESTADO_MUDOU';
  end if;
  update public.tenant_settings
  set settings = (v_settings - 'prompt_rollback' - 'prompt_revision') || jsonb_build_object('system_prompt', v_anterior->'system_prompt')
        || case when jsonb_typeof(v_anterior->'prompt_revision') = 'string'
             then jsonb_build_object('prompt_revision', v_anterior->'prompt_revision') else '{}'::jsonb end,
      updated_at = now()
  where tenant_id = '${id}';
end
$troca$;
commit;
`;
}

module.exports = { TROCAS, lerPrompt, md5, sqlAplicar, sqlDesfazer };

if (require.main === module) {
  const [slug, opcao, ...resto] = process.argv.slice(2);
  if (!slug || (opcao && opcao !== '--desfazer') || resto.length) {
    console.error('Uso: node scripts/prompt_sql.cjs <' + Object.keys(TROCAS).join('|') + '> [--desfazer]');
    process.exit(1);
  }
  process.stdout.write(opcao ? sqlDesfazer(slug) : sqlAplicar(slug));
}
