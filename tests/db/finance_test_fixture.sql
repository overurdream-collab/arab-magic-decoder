\set ON_ERROR_STOP on
\ir purchase_test_fixture.sql
RESET ROLE;
INSERT INTO auth.users(id,raw_user_meta_data) VALUES
 ('91000000-0000-4000-8000-000000000005','{"full_name":"Synthetic finance admin"}'),
 ('91000000-0000-4000-8000-000000000006','{"full_name":"Synthetic courier"}');
INSERT INTO public.user_roles(user_id,role) VALUES
 ('91000000-0000-4000-8000-000000000005','admin'),('91000000-0000-4000-8000-000000000006','delivery');
UPDATE public.finance_settings SET enabled=true;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.buyer_cancel_request(current_setting('qitaa.test.request_a')::uuid);
SELECT public.save_customer_address('{"label":"البيت","recipient":"عميل اصطناعي","phone":"777123456","city":"صنعاء","street":"شارع الاختبار","notes":""}') AS address_id \gset finance_
SELECT public.quote_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000001'::uuid],ARRAY[2],:'finance_address_id'::uuid) AS quote \gset finance_
SELECT public.submit_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000001'::uuid],ARRAY[2],:'finance_address_id'::uuid,ARRAY[1000]::numeric[],:'finance_quote'::jsonb->'address',gen_random_uuid()) AS checkout \gset finance_
SELECT set_config('finance.test.request',(:'finance_checkout'::jsonb->'request_ids'->>0),false);
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT public.seller_respond_to_request(current_setting('finance.test.request')::uuid,'accept');
SELECT pg_temp.expect_denial($q$SELECT public.finance_issue_invoice(ARRAY[current_setting('finance.test.request')::uuid],'{}',0,'seller',NULL,gen_random_uuid())$q$,'P0001','buyer purchase confirmation required before invoice');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.finance_confirm_purchase(ARRAY[current_setting('finance.test.request')::uuid],gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
CREATE FUNCTION pg_temp.issue_test_invoice(collector text DEFAULT 'seller') RETURNS uuid LANGUAGE sql SECURITY INVOKER AS $$
 SELECT public.finance_issue_invoice(ARRAY[current_setting('finance.test.request')::uuid],
 '{"name":"مصدر اصطناعي","address":"عنوان اصطناعي","registration":"TEST-REG","tax_id":"TEST-TAX","tax_statement":"نسبة اصطناعية لا تمثل ضريبة إنتاج"}',
 1500,collector,CASE WHEN collector='courier' THEN '91000000-0000-4000-8000-000000000006'::uuid ELSE NULL END,gen_random_uuid())
$$;
CREATE FUNCTION pg_temp.invoice_id() RETURNS uuid LANGUAGE sql SECURITY INVOKER AS $$ SELECT (public.finance_workspace()->'invoices'->0->>'id')::uuid $$;
CREATE FUNCTION pg_temp.current_invoice() RETURNS jsonb LANGUAGE sql SECURITY INVOKER AS $$ SELECT public.finance_workspace()->'invoices'->0 $$;
CREATE FUNCTION pg_temp.balance(book_name text,account_name text) RETURNS numeric LANGUAGE sql SECURITY INVOKER AS $$
 SELECT coalesce(sum((x->>'balance_minor')::numeric),0) FROM jsonb_array_elements(public.finance_workspace()->'balances') x WHERE x->>'book'=book_name AND x->>'account'=account_name
$$;
