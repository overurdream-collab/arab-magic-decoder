\set ON_ERROR_STOP on
BEGIN;
\ir finance_test_fixture.sql
SELECT pg_temp.issue_test_invoice() AS doc \gset issued_
SELECT set_config('finance.test.invoice',pg_temp.invoice_id()::text,false);
SELECT public.finance_record_collection(pg_temp.invoice_id(),200000,'SETTLED-RETURN-CASH',gen_random_uuid());
SELECT public.seller_respond_to_request(current_setting('finance.test.request')::uuid,'fulfill');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.finance_confirm_delivery(pg_temp.invoice_id(),'استلام اصطناعي قبل المرتجع',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT public.finance_propose_terms('94000000-0000-4000-8000-000000000001',750,'SETTLED-RETURN-AGREEMENT',gen_random_uuid()) AS id \gset term_
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT public.finance_accept_terms(:'term_id',gen_random_uuid());
SELECT public.finance_accrue_commission(pg_temp.invoice_id(),:'term_id',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT public.finance_settle_commission(pg_temp.invoice_id(),'SETTLED-RETURN-FEE-PAID',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.finance_request_case(pg_temp.invoice_id(),'مرتجع بعد سداد العمولة',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT (pg_temp.current_invoice()->'cases'->0->>'id')::uuid AS id \gset case_
SELECT public.finance_decide_case(:'case_id',true,false,'اعتماد مرتجع دون إعادة للمخزون',gen_random_uuid());
SELECT pg_temp.check_true(pg_temp.balance('platform','commission_revenue')=0 AND pg_temp.balance('platform','seller_refund_payable')=-13043,'settled commission is reversed into a merchant refund liability');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT pg_temp.check_true(pg_temp.current_invoice()->>'commission_minor' IS NULL AND (pg_temp.current_invoice()->>'refund_ready')::boolean=false,'buyer sees refund readiness without private commission amounts');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT pg_temp.expect_denial($q$SELECT public.finance_refund_buyer(pg_temp.invoice_id(),'too-early-refund',gen_random_uuid())$q$,'P0001','refund requires an approved case and return of any settled commission');
SELECT public.finance_refund_commission(pg_temp.invoice_id(),'PLATFORM-RETURN-PAID',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT public.finance_refund_buyer(pg_temp.invoice_id(),'CUSTOMER-RETURN-PAID',gen_random_uuid());
SELECT pg_temp.check_true(pg_temp.current_invoice()->>'state'='refunded','settled full-invoice return closes');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT pg_temp.check_true(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(public.finance_workspace()->'balances') b WHERE (b->>'balance_minor')::numeric<>0),'every seller and platform balance closes after settled return and refunds');
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
RESET ROLE;
SELECT pg_temp.check_true((SELECT stock_qty=3 FROM public.seller_offers WHERE id='95000000-0000-4000-8000-000000000001'),'no inventory is invented without physical-restock confirmation');
SELECT pg_temp.expect_denial(format('DO $x$ BEGIN INSERT INTO public.finance_journals(document_id,book,owner_id) VALUES(%L::uuid,%L,%L::uuid); SET CONSTRAINTS ALL IMMEDIATE; END $x$',:'issued_doc','platform','aaaaaaaa-0000-4000-8000-000000000001'),'P0001','unbalanced financial journal');
SELECT pg_temp.expect_denial(format('UPDATE public.finance_terms SET commission_bps=999 WHERE id=%L::uuid',:'term_id'),'P0001','financial agreement is immutable');
ROLLBACK;

-- Unpaid cancellations reverse only the claim, never fabricate a receipt/refund.
BEGIN;
\ir finance_test_fixture.sql
SELECT pg_temp.issue_test_invoice();
SELECT set_config('finance.test.invoice',pg_temp.invoice_id()::text,false);
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.finance_request_case(pg_temp.invoice_id(),'إلغاء قبل التحصيل',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT (pg_temp.current_invoice()->'cases'->0->>'id')::uuid AS id \gset case_
SELECT public.finance_decide_case(:'case_id',true,true,'إلغاء غير مدفوع مع إعادة الحجز',gen_random_uuid());
SELECT pg_temp.check_true(pg_temp.current_invoice()->>'state'='void' AND pg_temp.balance('seller','buyer_receivable')=0 AND pg_temp.balance('seller','pending_sales')=0,'unpaid cancellation closes receivable and pending sale');
SELECT pg_temp.expect_denial($q$SELECT public.finance_refund_buyer(pg_temp.invoice_id(),'no-cash-to-refund',gen_random_uuid())$q$,'P0001','refund requires an approved case and return of any settled commission');
SET CONSTRAINTS ALL IMMEDIATE;
RESET ROLE;
SELECT pg_temp.check_true((SELECT stock_qty=5 FROM public.seller_offers WHERE id='95000000-0000-4000-8000-000000000001'),'unpaid cancellation restores reserved stock once');
SELECT pg_temp.check_true(NOT EXISTS(SELECT 1 FROM public.finance_documents WHERE kind IN ('receipt','refund_voucher')),'no cash documents exist for an unpaid void');
ROLLBACK;
