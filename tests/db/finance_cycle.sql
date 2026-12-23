\set ON_ERROR_STOP on
BEGIN;
\ir finance_test_fixture.sql
SELECT pg_temp.issue_test_invoice() AS doc \gset issued_
SELECT set_config('finance.test.invoice',pg_temp.invoice_id()::text,false);
SELECT pg_temp.check_true(pg_temp.current_invoice()->>'commission_minor' IS NULL,'no commission is guessed before agreement');
SELECT pg_temp.check_true(pg_temp.current_invoice()->>'gross_minor'='200000' AND pg_temp.current_invoice()->>'net_minor'='173913' AND pg_temp.current_invoice()->>'tax_minor'='26087','tax is extracted from agreed gross using exact minor units');
SELECT pg_temp.expect_denial($q$SELECT pg_temp.issue_test_invoice()$q$,'P0001','invoice requires accepted, addressed and uninvoiced requests from one merchant checkout');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT pg_temp.expect_denial($q$SELECT public.buyer_cancel_request(current_setting('finance.test.request')::uuid)$q$,'P0001','invoiced request requires a financial cancellation case');
SELECT pg_temp.expect_denial($q$SELECT public.finance_record_collection(current_setting('finance.test.invoice')::uuid,200000,'fake-buyer-collection',gen_random_uuid())$q$,'P0001','collection not accessible to this actor');
SELECT pg_temp.check_true((public.finance_get_document(:'issued_doc'))->'payload'->'issuer'->>'name'='مصدر اصطناعي','buyer reads original merchant invoice');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',false);
SELECT pg_temp.check_true(jsonb_array_length(public.finance_workspace()->'invoices')=0,'other buyer cannot list invoice');
SELECT pg_temp.expect_denial(format('SELECT public.finance_get_document(%L::uuid)',:'issued_doc'),'P0001','financial document not accessible');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',false);
SELECT pg_temp.check_true(jsonb_array_length(public.finance_workspace()->'invoices')=0,'other merchant cannot list invoice');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT pg_temp.expect_denial($q$SELECT public.finance_record_collection(pg_temp.invoice_id(),199999,'wrong-amount',gen_random_uuid())$q$,'P0001','collection requires the exact outstanding invoice total and no pending case');
SELECT gen_random_uuid() AS id \gset command_
SELECT public.finance_record_collection(pg_temp.invoice_id(),200000,'SELLER-CASH-001',:'command_id') AS doc \gset receipt_
SELECT pg_temp.check_true(public.finance_record_collection(pg_temp.invoice_id(),200000,'SELLER-CASH-001',:'command_id')=:'receipt_doc'::uuid,'lost-response retry returns the same receipt');
SELECT pg_temp.expect_denial(format('SELECT public.finance_record_collection(pg_temp.invoice_id(),200000,%L,%L::uuid)','CHANGED-REFERENCE',:'command_id'),'P0001','financial command already used');
SELECT pg_temp.check_true(pg_temp.balance('seller','cash')=200000 AND pg_temp.balance('seller','buyer_receivable')=0,'merchant custody clears customer debt');
SELECT public.seller_respond_to_request(current_setting('finance.test.request')::uuid,'fulfill');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT public.finance_confirm_delivery(current_setting('finance.test.invoice')::uuid,'استلم العميل الاصطناعي القطع',gen_random_uuid());
SELECT pg_temp.check_true(jsonb_array_length(public.finance_workspace()->'balances')=0,'buyer never reads private books');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT pg_temp.expect_denial($q$SELECT public.finance_propose_terms('94000000-0000-4000-8000-000000000001',499,'BELOW-OWNER-FLOOR',gen_random_uuid())$q$,'P0001','invalid merchant agreement');
SELECT public.finance_propose_terms('94000000-0000-4000-8000-000000000001',750,'SYNTHETIC-AGREEMENT-7.5',gen_random_uuid()) AS id \gset term_
SELECT pg_temp.expect_denial(format('SELECT public.finance_accrue_commission(%L::uuid,%L::uuid,gen_random_uuid())',current_setting('finance.test.invoice'),:'term_id'),'P0001','commission requires delivery and an accepted merchant agreement');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000003',false);
SELECT public.finance_accept_terms(:'term_id',gen_random_uuid());
SELECT public.finance_accrue_commission(pg_temp.invoice_id(),:'term_id',gen_random_uuid()) AS doc \gset fee_
SELECT pg_temp.check_true(pg_temp.current_invoice()->>'commission_minor'='13043','merchant-agreed 7.5 percent is frozen on tax-exclusive basis');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000001',false);
SELECT pg_temp.expect_denial(format('SELECT public.finance_get_document(%L::uuid)',:'fee_doc'),'P0001','financial document not accessible');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
SELECT pg_temp.check_true(pg_temp.balance('platform','commission_revenue')=-13043 AND pg_temp.balance('platform','cash')=0,'platform recognizes only agreed commission, no gross cash');
SELECT public.finance_settle_commission(pg_temp.invoice_id(),'PLATFORM-COMMISSION-001',gen_random_uuid());
SELECT pg_temp.check_true(pg_temp.balance('platform','cash')=13043 AND pg_temp.balance('platform','seller_receivable')=0,'platform receipt reconciles merchant commission debt');
SELECT pg_temp.check_true(pg_temp.balance('seller','cash')=186957 AND pg_temp.balance('seller','platform_payable')=0,'merchant retains gross less commission');
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
RESET ROLE;
SELECT pg_temp.expect_denial(format('UPDATE public.finance_documents SET external_ref=%L WHERE id=%L::uuid','tamper',:'receipt_doc'),'P0001','financial records are immutable; use a linked corrective document');
SELECT pg_temp.check_true(NOT has_table_privilege('authenticated','public.finance_entries','INSERT') AND NOT has_table_privilege('service_role','public.finance_entries','INSERT'),'direct ledger posting denied to client and service role');
SELECT pg_temp.check_true(NOT has_function_privilege('authenticated','public.finance_post(uuid,text,uuid,jsonb)','EXECUTE') AND NOT has_function_privilege('anon','public.finance_workspace()','EXECUTE'),'private posting helper and anonymous financial reads denied');
SELECT pg_temp.check_true(NOT EXISTS(SELECT 1 FROM public.finance_journals j LEFT JOIN public.finance_entries e ON e.journal_id=j.id GROUP BY j.id HAVING count(e.id)<2 OR sum(e.debit_minor)<>sum(e.credit_minor)),'every owner book journal balances');

-- Independent merchants can reuse a local receipt number; the same custodian
-- cannot reuse one cash reference for a second posting.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',false);
SELECT public.buyer_cancel_request(current_setting('qitaa.test.request_b')::uuid);
SELECT public.save_customer_address('{"label":"عنوان ثان","recipient":"عميل ثان","phone":"777222333","city":"عدن","street":"شارع اصطناعي ثان","notes":""}') AS id \gset second_address_
SELECT public.quote_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000002'::uuid],ARRAY[1],:'second_address_id') AS quote \gset second_
SELECT public.submit_purchase_checkout(ARRAY['95000000-0000-4000-8000-000000000002'::uuid],ARRAY[1],:'second_address_id',ARRAY[2000]::numeric[],:'second_quote'::jsonb->'address',gen_random_uuid()) AS checkout \gset second_
SELECT (:'second_checkout'::jsonb->'request_ids'->>0)::uuid AS id \gset second_request_
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',false);
SELECT public.seller_respond_to_request(:'second_request_id','accept');
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',false);
SELECT public.finance_confirm_purchase(ARRAY[:'second_request_id'::uuid],gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000004',false);
SELECT public.finance_issue_invoice(ARRAY[:'second_request_id'::uuid],'{"name":"مصدر ثان","address":"عنوان التاجر الثاني","registration":"SECOND-REG","tax_id":"","tax_statement":"نسبة صفر اصطناعية"}',0,'seller',NULL,gen_random_uuid()) AS doc \gset second_invoice_
SELECT (public.finance_get_document(:'second_invoice_doc')->>'invoice_id')::uuid AS id \gset second_invoice_
SELECT public.finance_record_collection(:'second_invoice_id',200000,'SELLER-CASH-001',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000002',false);
SELECT public.finance_request_case(:'second_invoice_id','مرتجع اصطناعي قبل التسليم',gen_random_uuid());
SELECT set_config('request.jwt.claim.sub','91000000-0000-4000-8000-000000000005',false);
RESET ROLE;
SELECT id FROM public.finance_cases WHERE invoice_id=:'second_invoice_id' \gset second_case_
SELECT pg_temp.check_true((SELECT count(DISTINCT cash_scope)=2 FROM public.finance_documents WHERE kind='receipt' AND external_ref='SELLER-CASH-001'),'receipt references are isolated to the cash custodian');
SET ROLE authenticated;
SELECT public.finance_decide_case(:'second_case_id',true,true,'تأكيد رجوع القطعة للتاجر الثاني',gen_random_uuid());
SELECT pg_temp.expect_denial(format('SELECT public.finance_refund_buyer(%L::uuid,%L,gen_random_uuid())',:'second_invoice_id','SELLER-CASH-001'),'23505','duplicate key value violates unique constraint "finance_cash_reference"');
SELECT pg_temp.check_true(EXISTS(SELECT 1 FROM jsonb_array_elements(public.finance_workspace()->'invoices') x WHERE x->>'id'=:'second_invoice_id' AND x->>'state'='refund_pending'),'duplicate cash reference rolls back the entire refund');
SET CONSTRAINTS ALL IMMEDIATE;
ROLLBACK;
