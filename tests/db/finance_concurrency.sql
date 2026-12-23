\set ON_ERROR_STOP on
-- Last test in a disposable database. Keep posted synthetic records immutable;
-- the entire CI service database is discarded by the runner, never truncate here.
BEGIN;
\ir finance_test_fixture.sql
SELECT pg_temp.issue_test_invoice();
SELECT set_config('finance.test.race_invoice',pg_temp.invoice_id()::text,false);
RESET ROLE;
COMMIT;
CREATE EXTENSION IF NOT EXISTS dblink;
CREATE FUNCTION public.qitaa_test_delay_receipt() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$ BEGIN
 IF NEW.kind='receipt' THEN PERFORM pg_sleep(1.2); END IF; RETURN NEW;
END $$;
CREATE TRIGGER qitaa_test_delay_receipt BEFORE INSERT ON public.finance_documents FOR EACH ROW EXECUTE FUNCTION public.qitaa_test_delay_receipt();
SELECT dblink_connect('finance_a','dbname='||current_database());
SELECT dblink_connect('finance_b','dbname='||current_database());
SELECT dblink_exec('finance_a','SET ROLE authenticated');
SELECT dblink_exec('finance_b','SET ROLE authenticated');
SELECT dblink_exec('finance_a','SET request.jwt.claim.sub=''91000000-0000-4000-8000-000000000003''');
SELECT dblink_exec('finance_b','SET request.jwt.claim.sub=''91000000-0000-4000-8000-000000000003''');
SELECT dblink_send_query('finance_a',format('SELECT public.finance_record_collection(%L::uuid,200000,%L,gen_random_uuid())',current_setting('finance.test.race_invoice'),'FINANCE-RACE-A'));
SELECT dblink_send_query('finance_b',format('SELECT public.finance_record_collection(%L::uuid,200000,%L,gen_random_uuid())',current_setting('finance.test.race_invoice'),'FINANCE-RACE-B'));
SELECT count(*) AS result FROM dblink_get_result('finance_a',false) AS x(id uuid) \gset race_a_
SELECT count(*) AS result FROM dblink_get_result('finance_b',false) AS x(id uuid) \gset race_b_
SELECT pg_temp.check_true(:'race_a_result'::integer+:'race_b_result'::integer=1,'exactly one overlapping cash collection succeeds');
SELECT pg_temp.check_true((SELECT count(*)=1 FROM public.finance_documents WHERE kind='receipt'),'one receipt after concurrent collectors');
SELECT pg_temp.check_true((SELECT sum(e.debit_minor-e.credit_minor)=200000 FROM public.finance_entries e JOIN public.finance_journals j ON j.id=e.journal_id WHERE j.book='seller' AND e.account='cash'),'cash is posted once despite overlapping requests');
SELECT c.id,c.payload->>'reference' AS reference,c.result_id FROM public.finance_commands c WHERE c.kind='collection' \gset replay_
-- Drain libpq's terminal result before reusing each asynchronous connection.
SELECT * FROM dblink_get_result('finance_a') AS x(id uuid);
SELECT * FROM dblink_get_result('finance_b') AS x(id uuid);
SELECT dblink_send_query('finance_a',format('SELECT public.finance_record_collection(%L::uuid,200000,%L,%L::uuid)',current_setting('finance.test.race_invoice'),:'replay_reference',:'replay_id'));
SELECT dblink_send_query('finance_b',format('SELECT public.finance_record_collection(%L::uuid,200000,%L,%L::uuid)',current_setting('finance.test.race_invoice'),:'replay_reference',:'replay_id'));
SELECT pg_temp.check_true((SELECT id=:'replay_result_id'::uuid FROM dblink_get_result('finance_a') AS x(id uuid)),'first concurrent retry returns original document');
SELECT pg_temp.check_true((SELECT id=:'replay_result_id'::uuid FROM dblink_get_result('finance_b') AS x(id uuid)),'second concurrent retry returns original document');
SELECT dblink_disconnect('finance_a');
SELECT dblink_disconnect('finance_b');
DROP TRIGGER qitaa_test_delay_receipt ON public.finance_documents;
DROP FUNCTION public.qitaa_test_delay_receipt();
SELECT pg_temp.check_true(NOT EXISTS(SELECT 1 FROM public.finance_journals j JOIN public.finance_entries e ON e.journal_id=j.id GROUP BY j.id HAVING sum(e.debit_minor)<>sum(e.credit_minor)),'all committed journals balance after the race');
