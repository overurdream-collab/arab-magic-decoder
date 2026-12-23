\set ON_ERROR_STOP on
BEGIN;
\ir finance_test_fixture.sql
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.buyer_cancel_request(current_setting('finance.test.request')::uuid);
RESET ROLE;
INSERT INTO public.catalog_parts(id,category_id,oem_number,name_ar,name_en) VALUES('93000000-0000-4000-8000-000000000002','92000000-0000-4000-8000-000000000001','MULTILINE-TEST','بند اختبار ثان','Second test line');
INSERT INTO public.seller_offers(id,seller_id,part_id,price_yer,stock_qty) VALUES('95000000-0000-4000-8000-000000000003','94000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000002',1250.25,7);
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.quote_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000001'::uuid,'95000000-0000-4000-8000-000000000003'::uuid],ARRAY[2,3],:'finance_address_id'::uuid) AS quote \gset multi_
SELECT public.submit_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000001'::uuid,'95000000-0000-4000-8000-000000000003'::uuid],ARRAY[2,3],:'finance_address_id'::uuid,ARRAY[1000,1250.25]::numeric[],:'multi_quote'::jsonb->'address',gen_random_uuid()) AS checkout \gset multi_
SELECT set_config('finance.test.multi_ids',(:'multi_checkout'::jsonb->'request_ids')::text,false);
CREATE FUNCTION pg_temp.multi_ids() RETURNS uuid[] LANGUAGE sql SECURITY INVOKER AS $$ SELECT array_agg(x::uuid) FROM jsonb_array_elements_text(current_setting('finance.test.multi_ids')::jsonb) x $$;
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT public.seller_respond_to_request(x,'accept') FROM unnest(pg_temp.multi_ids()) x;
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.finance_confirm_purchase(ARRAY[(pg_temp.multi_ids())[1]],gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
CREATE FUNCTION pg_temp.issue_multi() RETURNS uuid LANGUAGE sql SECURITY INVOKER AS $$
 SELECT public.finance_issue_invoice(pg_temp.multi_ids(),'{"name":"مصدر متعدد","address":"عنوان اصطناعي","registration":"TEST-MULTI","tax_id":"","tax_statement":"نسبة صفر اصطناعية لهذا الاختبار"}',0,'seller',NULL,gen_random_uuid())
$$;
SELECT pg_temp.expect_denial('SELECT pg_temp.issue_multi()','P0001','buyer purchase confirmation required before invoice');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.finance_confirm_purchase(ARRAY[(pg_temp.multi_ids())[2]],gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT pg_temp.issue_multi() AS doc \gset invoice_
SELECT pg_temp.check_true((public.finance_get_document(:'invoice_doc'))->'payload'->>'gross_minor'='575075','multi-line prices and quantities preserve fractional minor units');
SELECT pg_temp.check_true(jsonb_array_length(public.finance_get_document(:'invoice_doc')->'payload'->'items')=2,'one merchant invoice contains both lines');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.finance_request_case(pg_temp.invoice_id(),'إلغاء كامل الفاتورة متعددة البنود',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT (pg_temp.current_invoice()->'cases'->0->>'id')::uuid AS id \gset case_
SELECT public.finance_decide_case(:'case_id',true,true,'إعادة جميع البنود المحجوزة فعلياً',gen_random_uuid());
SET CONSTRAINTS ALL IMMEDIATE;
RESET ROLE;
SELECT pg_temp.check_true((SELECT count(DISTINCT purchase_consent_id)=2 FROM public.finance_invoice_lines),'each separately confirmed line retains its own immutable buyer consent');
SELECT pg_temp.check_true((SELECT stock_qty=5 FROM public.seller_offers WHERE id='95000000-0000-4000-8000-000000000001') AND (SELECT stock_qty=7 FROM public.seller_offers WHERE id='95000000-0000-4000-8000-000000000003'),'multi-line void restores each reservation exactly once');
ROLLBACK;
