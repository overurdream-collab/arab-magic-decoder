\set ON_ERROR_STOP on
BEGIN;
\ir purchase_test_fixture.sql
RESET ROLE;
INSERT INTO auth.users(id,raw_user_meta_data) VALUES
 ('91000000-0000-4000-8000-000000000005','{}'),
 ('91000000-0000-4000-8000-000000000006','{}');
INSERT INTO public.user_roles(user_id,role) VALUES
 ('91000000-0000-4000-8000-000000000005','delivery'),
 ('91000000-0000-4000-8000-000000000006','delivery');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT public.seller_respond_to_request(current_setting('qitaa.test.request_a')::uuid,'accept');
SELECT public.seller_respond_to_request(current_setting('qitaa.test.request_a')::uuid,'fulfill');
SELECT set_config('qitaa.test.handoff',public.create_delivery_handoff(current_setting('qitaa.test.request_a')::uuid)::text,false);
SELECT pg_temp.expect_denial('SELECT public.assign_delivery_handoff(current_setting(''qitaa.test.handoff'')::uuid,''91000000-0000-4000-8000-000000000001'')','P0001','invalid courier');
SELECT public.assign_delivery_handoff(current_setting('qitaa.test.handoff')::uuid,'91000000-0000-4000-8000-000000000005');
SELECT public.assign_delivery_handoff(current_setting('qitaa.test.handoff')::uuid,'91000000-0000-4000-8000-000000000005');
SELECT pg_temp.check_true((SELECT count(*)=2 FROM public.delivery_handoff_events),'assignment audit exactly once');
SELECT pg_temp.expect_denial('SELECT public.assign_delivery_handoff(current_setting(''qitaa.test.handoff'')::uuid,''91000000-0000-4000-8000-000000000006'')','P0001','invalid delivery transition');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT pg_temp.check_true((SELECT count(*)=1 FROM public.delivery_handoffs WHERE status='assigned'),'assigned courier sees handoff');
SELECT pg_temp.check_true((SELECT count(*)=2 FROM public.delivery_handoff_events),'assigned courier sees audit');
SELECT pg_temp.expect_denial('SELECT public.assign_delivery_handoff(current_setting(''qitaa.test.handoff'')::uuid,''91000000-0000-4000-8000-000000000005'')','P0001','handoff not accessible');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000006',false);
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.delivery_handoffs),'unassigned courier isolated');
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.delivery_handoff_events),'unassigned courier audit isolated');
ROLLBACK;
