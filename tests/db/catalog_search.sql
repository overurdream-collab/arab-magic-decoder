\set ON_ERROR_STOP on
BEGIN;
\ir purchase_test_fixture.sql
RESET ROLE;
INSERT INTO public.catalog_parts(id,category_id,oem_number,name_ar,name_en,alt_numbers)
SELECT ('a3000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,
 '92000000-0000-4000-8000-000000000001','GLOBAL-'||n,'اختبار بحث '||lpad(n::text,3,'0'),'Global test '||n,ARRAY['ALTERNATE-'||n]
FROM generate_series(1,90) n;
INSERT INTO public.seller_offers(id,seller_id,part_id,price_yer,stock_qty)
SELECT ('a5000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'94000000-0000-4000-8000-000000000001',
 ('a3000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,n*100,5 FROM generate_series(1,90) n;
-- A very cheap sold-out offer and a cheap unverified offer must never distort comparison.
INSERT INTO auth.users(id) VALUES ('91000000-0000-4000-8000-000000000005');
INSERT INTO public.sellers(id,owner_id,name,city,is_verified) VALUES ('94000000-0000-4000-8000-000000000003','91000000-0000-4000-8000-000000000005','Unverified search test','Test city',false);
INSERT INTO public.seller_offers(id,seller_id,part_id,price_yer,stock_qty) VALUES
 ('a5000000-0000-4000-8000-000000000091','94000000-0000-4000-8000-000000000003','a3000000-0000-4000-8000-000000000090',1,5),
 ('a5000000-0000-4000-8000-000000000092','94000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000090',2,0);
SET ROLE anon;
SELECT pg_temp.check_true((public.search_catalog_page('{"q":"GLOBAL-","pageSize":24}')->>'total')::integer=90,'total counts all matches before page limit');
SELECT pg_temp.check_true(jsonb_array_length(public.search_catalog_page('{"q":"GLOBAL-","pageSize":24}')->'items')=24,'first page bounded');
SELECT pg_temp.check_true((public.search_catalog_page('{"q":"GLOBAL-","pageSize":24,"page":4}')->'items'->0->>'oem_number')='GLOBAL-73','page four reaches records beyond first sixty');
SELECT pg_temp.check_true((public.search_catalog_page('{"q":"GLOBAL-","minPrice":8600}')->>'total')::integer=5,'global price filter includes records beyond former limit');
SELECT pg_temp.check_true((public.search_catalog_page('{"q":"GLOBAL-","sort":"price_desc"}')->'items'->0->>'oem_number')='GLOBAL-90','global price order before pagination');
SELECT pg_temp.check_true((public.search_catalog_page('{"q":"GLOBAL-90"}')->'items'->0->'seller_offers'->0->>'price_yer')::numeric=9000,'sold-out and unverified prices excluded');
SELECT pg_temp.check_true((public.search_catalog_page('{"q":"ALTERNATE-90"}')->>'total')::integer=1,'alternate part numbers searchable');
SELECT pg_temp.check_true((public.search_catalog_page('{"q":"GLOBAL-%"}')->>'total')::integer=0,'user wildcard treated literally');
SELECT pg_temp.check_true((public.search_catalog_page('{"q":"GLOBAL-","page":10}')->'items')='[]'::jsonb,'out-of-range page empty without discarding total');
SELECT pg_temp.expect_denial($q$SELECT public.search_catalog_page('{"minPrice":500,"maxPrice":100}')$q$,'P0001','invalid search filters');
SELECT pg_temp.expect_denial($q$SELECT public.search_catalog_page('{"pageSize":1000}')$q$,'P0001','invalid search filters');
SELECT pg_temp.expect_denial($q$SELECT public.search_catalog_page('{"page":0}')$q$,'P0001','invalid search filters');
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT pg_temp.check_true((public.search_catalog_page('{"q":"GLOBAL-90"}')->'items'->0->'seller_offers'->0->>'price_yer')::numeric=9000,'unverified seller cannot publish own private offer through public search');
ROLLBACK;
