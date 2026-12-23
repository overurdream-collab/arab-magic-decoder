\set ON_ERROR_STOP on
BEGIN;
\ir finance_test_fixture.sql
SELECT pg_temp.issue_test_invoice('courier') AS doc \gset issued_
SELECT set_config('finance.test.invoice',pg_temp.invoice_id()::text,false);
SELECT pg_temp.expect_denial($q$SELECT public.finance_record_collection(pg_temp.invoice_id(),200000,'merchant-not-custodian',gen_random_uuid())$q$,'P0001','collection not accessible to this actor');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000006',false);
SELECT public.finance_record_collection(pg_temp.invoice_id(),200000,'COURIER-CASH-001',gen_random_uuid());
SELECT pg_temp.check_true(pg_temp.balance('courier','cash')=200000 AND pg_temp.balance('courier','merchant_payable')=-200000,'courier holds merchant funds as custody liability');
SELECT pg_temp.expect_denial($q$SELECT public.finance_remit_courier(pg_temp.invoice_id(),'self-remittance',gen_random_uuid())$q$,'P0001','merchant receipt confirmation required');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT pg_temp.check_true(pg_temp.balance('seller','courier_receivable')=200000 AND pg_temp.balance('seller','cash')=0,'merchant has a claim on courier, not fictitious cash');
SELECT public.finance_remit_courier(pg_temp.invoice_id(),'MERCHANT-RECEIVED-COURIER-001',gen_random_uuid());
SELECT public.seller_respond_to_request(current_setting('finance.test.request')::uuid,'fulfill');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.finance_confirm_delivery(pg_temp.invoice_id(),'استلمت جميع القطع الاصطناعية',gen_random_uuid());
SELECT public.finance_request_case(pg_temp.invoice_id(),'مرتجع كامل اصطناعي بعد الاستلام',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT public.finance_propose_terms('94000000-0000-4000-8000-000000000001',500,'SYNTHETIC-AGREEMENT-5',gen_random_uuid()) AS id \gset term_
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT public.finance_accept_terms(:'term_id',gen_random_uuid());
SELECT pg_temp.expect_denial(format('SELECT public.finance_accrue_commission(pg_temp.invoice_id(),%L::uuid,gen_random_uuid())',:'term_id'),'P0001','commission requires delivery and an accepted merchant agreement');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT (pg_temp.current_invoice()->'cases'->0->>'id')::uuid AS id \gset case_
SELECT public.finance_decide_case(:'case_id',true,true,'تأكيد رجوع جميع القطع للمخزون',gen_random_uuid());
SELECT pg_temp.check_true(pg_temp.balance('courier','cash')=0 AND pg_temp.balance('courier','merchant_payable')=0,'remittance closes courier custody book');
SELECT pg_temp.check_true(pg_temp.balance('seller','sales')=0 AND pg_temp.balance('seller','tax_payable')=0 AND pg_temp.balance('seller','buyer_refund_payable')=-200000,'credit note reverses merchant sale and tax into customer refund liability');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000006',false);
SELECT pg_temp.expect_denial($q$SELECT public.finance_refund_buyer(pg_temp.invoice_id(),'courier-no-longer-custodian',gen_random_uuid())$q$,'P0001','refund confirmation requires the cash custodian');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT public.finance_refund_buyer(pg_temp.invoice_id(),'MERCHANT-REFUND-001',gen_random_uuid());
SELECT pg_temp.check_true(pg_temp.current_invoice()->>'state'='refunded' AND pg_temp.balance('seller','cash')=0 AND pg_temp.balance('seller','buyer_refund_payable')=0,'merchant refund closes full-invoice return');
SET CONSTRAINTS ALL IMMEDIATE;
RESET ROLE;
SELECT pg_temp.check_true((SELECT stock_qty=5 FROM public.seller_offers WHERE id='95000000-0000-4000-8000-000000000001'),'approved physical return restores exactly reserved quantity');
SELECT pg_temp.check_true((SELECT count(*)=1 FROM public.finance_stock_returns),'one immutable stock return record');
ROLLBACK;
