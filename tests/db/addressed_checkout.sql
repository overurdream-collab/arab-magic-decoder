\set ON_ERROR_STOP on
BEGIN;
\ir purchase_test_fixture.sql
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.buyer_cancel_request(current_setting('qitaa.test.request_a')::uuid);
SELECT set_config('qitaa.test.address',public.save_customer_address('{"label":"المنزل","recipient":"عميل اختبار","phone":"777123456","city":"صنعاء","street":"شارع الاختبار","notes":"قرب المدرسة"}')::text,false);
SELECT pg_temp.check_true(jsonb_array_length(public.list_my_addresses())=1,'buyer sees saved address');
SELECT set_config('qitaa.test.quote',public.quote_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000001'::uuid,'95000000-0000-4000-8000-000000000002'::uuid],ARRAY[2,1],current_setting('qitaa.test.address')::uuid)::text,false);
SELECT pg_temp.check_true((current_setting('qitaa.test.quote')::jsonb->>'subtotal')::numeric=4000,'quote uses current server prices');

-- Another buyer cannot read or change the first buyer's address or use it at checkout.
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',false);
SELECT pg_temp.check_true(jsonb_array_length(public.list_my_addresses())=0,'address book isolated');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.customer_addresses),'address RLS isolated');
SELECT pg_temp.expect_denial($q$SELECT public.delete_customer_address(current_setting('qitaa.test.address')::uuid)$q$,'P0001','address not accessible');
SELECT pg_temp.expect_denial($q$SELECT public.save_customer_address('{"label":"x"}',current_setting('qitaa.test.address')::uuid)$q$,'P0001','address not accessible');
SELECT pg_temp.expect_denial($q$SELECT public.quote_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000001'::uuid],ARRAY[1],current_setting('qitaa.test.address')::uuid)$q$,'P0001','address not accessible');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
CREATE FUNCTION pg_temp.submit_checkout(prices numeric[],token uuid DEFAULT '97000000-0000-4000-8000-000000000001') RETURNS jsonb LANGUAGE sql SECURITY INVOKER AS $$
 SELECT public.submit_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000001'::uuid,'95000000-0000-4000-8000-000000000002'::uuid],ARRAY[2,1],current_setting('qitaa.test.address')::uuid,prices,current_setting('qitaa.test.quote')::jsonb->'address',token)
$$;
SELECT pg_temp.expect_denial($q$SELECT pg_temp.submit_checkout(ARRAY[1,2000]::numeric[])$q$,'P0001','price changed; review again');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.purchase_checkouts),'rejected checkout rolls back token');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.purchase_requests WHERE buyer_id=auth.uid() AND status='requested'),'rejected checkout creates no partial requests');
SELECT set_config('qitaa.test.receipt',pg_temp.submit_checkout(ARRAY[1000,2000]::numeric[])::text,false);
SELECT pg_temp.check_true((SELECT count(*)=2 FROM public.purchase_requests WHERE buyer_id=auth.uid() AND status='requested'),'two addressed requests created atomically');
SELECT pg_temp.check_true((SELECT sum(stock_qty)=12 FROM public.seller_offers WHERE id IN ('95000000-0000-4000-8000-000000000001','95000000-0000-4000-8000-000000000002')),'submission does not reserve before seller acceptance');
SELECT pg_temp.check_true(pg_temp.submit_checkout(ARRAY[1000,2000]::numeric[]) = current_setting('qitaa.test.receipt')::jsonb,'retry returns original receipt');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.submit_checkout(ARRAY[1000,999]::numeric[])$q$,'P0001','confirmation token reused');
SELECT pg_temp.check_true((SELECT count(*)=1 FROM public.purchase_checkouts),'one checkout after repeated submission');

-- Saved address edits and deletion do not rewrite historical snapshots or break receipt replay.
SELECT public.save_customer_address('{"label":"مكتب","recipient":"عميل اختبار","phone":"777123456","city":"عدن","street":"عنوان جديد","notes":""}',current_setting('qitaa.test.address')::uuid);
SELECT pg_temp.check_true(EXISTS(SELECT 1 FROM jsonb_array_elements(public.list_my_purchase_requests()) x WHERE x->'address_snapshot'->>'city'='صنعاء'),'buyer order retains original address');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.submit_checkout(ARRAY[1000,2000]::numeric[],'97000000-0000-4000-8000-000000000002')$q$,'P0001','address changed; review again');
SELECT public.delete_customer_address(current_setting('qitaa.test.address')::uuid);
SELECT pg_temp.check_true(pg_temp.submit_checkout(ARRAY[1000,2000]::numeric[]) = current_setting('qitaa.test.receipt')::jsonb,'receipt replay survives address deletion');
SELECT set_config('qitaa.test.checkout_request',(SELECT id::text FROM public.purchase_requests WHERE buyer_id=auth.uid() AND offer_id='95000000-0000-4000-8000-000000000001' AND status='requested'),false);
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT pg_temp.check_true(EXISTS(SELECT 1 FROM jsonb_array_elements(public.list_seller_purchase_requests()) x WHERE x->'address_snapshot'->>'city'='صنعاء'),'seller sees own request delivery snapshot');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.purchase_checkouts),'seller cannot read buyer checkout payload');
SELECT public.seller_respond_to_request(current_setting('qitaa.test.checkout_request')::uuid,'accept');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.buyer_cancel_request(current_setting('qitaa.test.checkout_request')::uuid);
SELECT pg_temp.check_true((SELECT stock_qty=5 FROM public.seller_offers WHERE id='95000000-0000-4000-8000-000000000001'),'addressed request cancellation restores reservation');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',false);
SELECT pg_temp.check_true(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.list_my_purchase_requests()) x WHERE x->>'checkout_id'=(current_setting('qitaa.test.receipt')::jsonb->>'checkout_id')),'outsider cannot see addressed request');
-- A duplicate on the second item must roll back the first item and checkout header.
SELECT set_config('qitaa.test.address',public.save_customer_address('{"label":"العمل","recipient":"عميل آخر","phone":"777654321","city":"عدن","street":"شارع الاختبار","notes":""}')::text,false);
SELECT set_config('qitaa.test.quote',public.quote_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000001'::uuid,'95000000-0000-4000-8000-000000000002'::uuid],ARRAY[2,1],current_setting('qitaa.test.address')::uuid)::text,false);
DO $$ BEGIN
 BEGIN
  PERFORM pg_temp.submit_checkout(ARRAY[1000,2000]::numeric[]);
  RAISE EXCEPTION 'FAIL: duplicate request accepted';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
END $$;
SELECT pg_temp.check_true((SELECT count(*)=1 FROM public.purchase_requests WHERE buyer_id=auth.uid()),'later duplicate rolls back earlier item');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.purchase_checkouts),'later duplicate leaves no checkout header');
RESET ROLE;
-- Administrator sees the frozen address through the authorized existing reader.
INSERT INTO public.user_roles(user_id,role) VALUES ('91000000-0000-4000-8000-000000000004','admin');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',false);
SELECT pg_temp.check_true(EXISTS(SELECT 1 FROM jsonb_array_elements(public.list_admin_purchase_requests()) x WHERE x->'address_snapshot'->>'city'='صنعاء'),'admin reads addressed request through scoped RPC');
RESET ROLE;
SELECT pg_temp.check_true(NOT has_function_privilege('anon','public.submit_purchase_checkout(uuid[],integer[],uuid,numeric[],jsonb,uuid)','execute'),'anonymous checkout denied');
SELECT pg_temp.check_true(NOT has_table_privilege('authenticated','public.customer_addresses','UPDATE') AND NOT has_table_privilege('authenticated','public.purchase_checkouts','UPDATE'),'direct snapshot and address mutation denied');
ROLLBACK;
