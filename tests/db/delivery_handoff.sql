\set ON_ERROR_STOP on
BEGIN;
\ir purchase_test_fixture.sql
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT pg_temp.expect_denial(
 'SELECT public.create_delivery_handoff(current_setting(''qitaa.test.request_a'')::uuid)',
 'P0001','request not fulfilled');
SELECT public.seller_respond_to_request(current_setting('qitaa.test.request_a')::uuid,'accept');
SELECT public.seller_respond_to_request(current_setting('qitaa.test.request_a')::uuid,'fulfill');
SELECT set_config('qitaa.test.handoff',public.create_delivery_handoff(current_setting('qitaa.test.request_a')::uuid)::text,false);
SELECT pg_temp.check_true(public.create_delivery_handoff(current_setting('qitaa.test.request_a')::uuid)::text=current_setting('qitaa.test.handoff'),'idempotent handoff');
SELECT pg_temp.check_true((SELECT count(*)=1 FROM public.delivery_handoff_events),'single creation event');
SELECT pg_temp.check_true((SELECT stock_qty=3 FROM public.seller_offers WHERE id='95000000-0000-4000-8000-000000000001'),'handoff leaves reserved stock unchanged');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT pg_temp.check_true((SELECT count(*)=1 FROM public.delivery_handoffs WHERE status='awaiting_dispatch'),'buyer sees handoff');
SELECT pg_temp.check_true((SELECT count(*)=1 FROM public.delivery_handoff_events),'buyer sees audit');
SELECT pg_temp.expect_denial('SELECT public.create_delivery_handoff(current_setting(''qitaa.test.request_a'')::uuid)','P0001','request not accessible');
SELECT pg_temp.expect_denial('UPDATE public.delivery_handoffs SET status=''awaiting_dispatch''','42501','permission denied for table delivery_handoffs');
SELECT pg_temp.expect_denial('DELETE FROM public.delivery_handoff_events','42501','permission denied for table delivery_handoff_events');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',false);
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.delivery_handoffs),'other buyer cannot see handoff');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.delivery_handoff_events),'other buyer cannot see audit');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',false);
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.delivery_handoffs),'other seller cannot see handoff');
SELECT pg_temp.expect_denial('SELECT public.create_delivery_handoff(current_setting(''qitaa.test.request_a'')::uuid)','P0001','request not accessible');
ROLLBACK;
