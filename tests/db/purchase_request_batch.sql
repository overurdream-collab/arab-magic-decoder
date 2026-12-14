\set ON_ERROR_STOP on
BEGIN;
\ir purchase_test_fixture.sql
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT pg_temp.expect_denial(
 $$SELECT public.create_purchase_request_batch(ARRAY['95000000-0000-4000-8000-000000000001'::uuid,'95000000-0000-4000-8000-000000000002'::uuid],ARRAY[1,20])$$,
 'P0001','offer unavailable');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.purchase_requests WHERE buyer_id=auth.uid()),'failed batch rolls back earlier request');
SELECT pg_temp.expect_denial(
 $$SELECT public.create_purchase_request_batch(ARRAY['95000000-0000-4000-8000-000000000001'::uuid,'95000000-0000-4000-8000-000000000001'::uuid],ARRAY[1,1])$$,
 'P0001','duplicate batch offer');
SELECT pg_temp.check_true(cardinality(public.create_purchase_request_batch(
 ARRAY['95000000-0000-4000-8000-000000000001'::uuid,'95000000-0000-4000-8000-000000000002'::uuid],ARRAY[1,2]))=2,'two requests created');
SELECT pg_temp.check_true((SELECT count(*)=2 FROM public.purchase_requests WHERE buyer_id=auth.uid()),'batch buyer owns both requests');
SELECT pg_temp.check_true((SELECT sum(qty*price_yer)=5000 FROM public.purchase_requests WHERE buyer_id=auth.uid()),'server prices used');
-- Verify item cancellation and buyer isolation for a submitted batch.
SELECT pg_temp.check_session('91000000-0000-4000-8000-000000000003');
SELECT set_config('qitaa.test.batch_first', (SELECT id::text FROM public.purchase_requests WHERE buyer_id=auth.uid() AND qty=1),false);
SELECT set_config('qitaa.test.batch_second', (SELECT id::text FROM public.purchase_requests WHERE buyer_id=auth.uid() AND qty=2),false);
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT pg_temp.check_session('91000000-0000-4000-8000-000000000001');
SELECT pg_temp.check_true(
 (SELECT count(*)=0 FROM public.purchase_requests WHERE id=current_setting('qitaa.test.batch_second')::uuid),
 'unrelated buyer cannot read batch request');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT pg_temp.check_true(public.buyer_cancel_request(current_setting('qitaa.test.batch_second')::uuid),'batch owner cancels one item');
SELECT pg_temp.check_true(
 (SELECT status::text='cancelled' FROM public.purchase_requests WHERE id=current_setting('qitaa.test.batch_second')::uuid),
 'cancelled batch item has cancelled status');
SELECT pg_temp.check_true(
 (SELECT status::text='requested' FROM public.purchase_requests WHERE id=current_setting('qitaa.test.batch_first')::uuid),
 'cancelling one batch item leaves sibling requested');
ROLLBACK;
