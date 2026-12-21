\set ON_ERROR_STOP on
BEGIN;
\ir purchase_test_fixture.sql
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT pg_temp.check_true((public.get_seller_overview('94000000-0000-4000-8000-000000000001')->>'offers')::int=1,'metrics include only own offers');
SELECT pg_temp.check_true((public.get_seller_overview('94000000-0000-4000-8000-000000000001')->>'requested')::int=1,'metrics include only own requests');
SELECT pg_temp.check_true((public.get_seller_overview('94000000-0000-4000-8000-000000000001')->>'low_stock_count')::int=1,'default low-stock threshold applied');
SELECT pg_temp.expect_denial($q$SELECT public.get_seller_overview('94000000-0000-4000-8000-000000000002')$q$,'P0001','seller not accessible');
SELECT set_config('qitaa.test.settings',jsonb_build_object('name','متجر محدث','city','صنعاء','district','حي الاختبار','phone','777123456','low_stock_threshold',2,'is_verified',false,'rating',0,
 'opening_hours',(SELECT jsonb_agg(jsonb_build_object('day',n,'closed',n=5,'open','09:00','close','18:00')) FROM generate_series(0,6)n))::text,false);
SELECT pg_temp.expect_denial($q$SELECT public.save_seller_settings('94000000-0000-4000-8000-000000000002',current_setting('qitaa.test.settings')::jsonb)$q$,'P0001','seller not accessible');
SELECT public.save_seller_settings('94000000-0000-4000-8000-000000000001',current_setting('qitaa.test.settings')::jsonb);
SELECT pg_temp.check_true((SELECT name='متجر محدث' AND city='صنعاء' AND is_verified AND rating=4.5 FROM public.sellers WHERE id='94000000-0000-4000-8000-000000000001'),'editable store data saved without changing protected fields');
SELECT pg_temp.check_true((public.get_seller_overview('94000000-0000-4000-8000-000000000001')->'settings'->>'low_stock_threshold')::int=2,'threshold persists');
SELECT pg_temp.check_true(jsonb_array_length(public.get_seller_overview('94000000-0000-4000-8000-000000000001')->'settings'->'opening_hours')=7,'weekly opening hours persist');
SELECT pg_temp.check_true((public.get_seller_overview('94000000-0000-4000-8000-000000000001')->>'low_stock_count')::int=0,'threshold changes real inventory alerts');
SELECT pg_temp.expect_denial($q$SELECT public.save_seller_settings('94000000-0000-4000-8000-000000000001',jsonb_set(current_setting('qitaa.test.settings')::jsonb,'{opening_hours,0,close}','"08:00"'))$q$,'P0001','invalid opening hours');
SELECT pg_temp.expect_denial($q$SELECT public.save_seller_settings('94000000-0000-4000-8000-000000000001',jsonb_set(current_setting('qitaa.test.settings')::jsonb,'{opening_hours,0,day}','1'))$q$,'P0001','invalid opening hours');
SELECT public.seller_respond_to_request(current_setting('qitaa.test.request_a')::uuid,'accept');
SELECT pg_temp.check_true((public.get_seller_overview('94000000-0000-4000-8000-000000000001')->>'accepted')::int=1 AND (public.get_seller_overview('94000000-0000-4000-8000-000000000001')->>'requested')::int=0,'acceptance updates state metrics');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',false);
SELECT pg_temp.check_true((SELECT count(*)=0 FROM public.seller_settings),'settings table RLS isolates other seller');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT pg_temp.expect_denial($q$SELECT public.get_seller_overview('94000000-0000-4000-8000-000000000001')$q$,'P0001','seller not accessible');
RESET ROLE;
SELECT pg_temp.check_true(NOT has_function_privilege('anon','public.get_seller_overview(uuid)','execute'),'anonymous metrics denied');
SELECT pg_temp.check_true(NOT has_table_privilege('authenticated','public.seller_settings','UPDATE'),'settings direct writes denied');
ROLLBACK;
