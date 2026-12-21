\set ON_ERROR_STOP on
BEGIN;
CREATE FUNCTION pg_temp.check_true(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF; RAISE NOTICE 'PASS: %',label; END $$;
SELECT pg_temp.check_true(NOT has_table_privilege('anon','public.sms_gateway_jobs','SELECT') AND NOT has_table_privilege('authenticated','public.sms_gateway_jobs','SELECT'),'SMS jobs invisible to public clients');
SELECT pg_temp.check_true(NOT has_function_privilege('authenticated','public.claim_gateway_sms(text)','EXECUTE'),'authenticated customers cannot claim SMS');
INSERT INTO public.sms_gateway_devices(id,active) VALUES ('synthetic-device',true),('revoked-device',false);
SET ROLE service_role;
SELECT set_config('qitaa.test.sms_id',public.enqueue_gateway_sms('synthetic-event','encrypted-envelope-fixture',now()+interval '2 minutes')::text,false);
SELECT pg_temp.check_true(public.enqueue_gateway_sms('synthetic-event','different-encrypted-retry',now()+interval '2 minutes')::text=current_setting('qitaa.test.sms_id'),'hook retry deduplicated by verified event id');
SELECT pg_temp.check_true((SELECT count(*)=1 FROM public.sms_gateway_jobs),'one queued message after duplicate hook');
SELECT set_config('qitaa.test.claim',public.claim_gateway_sms('synthetic-device')::text,false);
SELECT pg_temp.check_true(current_setting('qitaa.test.claim')::jsonb->>'ciphertext'='encrypted-envelope-fixture','device claims original envelope');
SELECT pg_temp.check_true((SELECT ciphertext IS NULL FROM public.sms_gateway_jobs WHERE id=current_setting('qitaa.test.sms_id')::uuid),'encrypted payload erased on claim');
SELECT pg_temp.check_true(public.claim_gateway_sms('synthetic-device') IS NULL,'claimed message never automatically redispatched');
SELECT pg_temp.check_true(public.ack_gateway_sms('synthetic-device',current_setting('qitaa.test.sms_id')::uuid,(current_setting('qitaa.test.claim')::jsonb->>'claim_token')::uuid,'submitted'),'device acknowledges submission');
SELECT pg_temp.check_true(public.ack_gateway_sms('synthetic-device',current_setting('qitaa.test.sms_id')::uuid,(current_setting('qitaa.test.claim')::jsonb->>'claim_token')::uuid,'submitted'),'repeated acknowledgement idempotent');
DO $$ BEGIN
 BEGIN
  PERFORM public.ack_gateway_sms('synthetic-device',current_setting('qitaa.test.sms_id')::uuid,gen_random_uuid(),'failed');
  RAISE EXCEPTION 'FAIL: different claim token accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'SMS job not accessible' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.claim_gateway_sms('revoked-device');RAISE EXCEPTION 'FAIL: revoked device accepted';
 EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'device not active' THEN RAISE; END IF; END;
END $$;
INSERT INTO public.sms_gateway_jobs(event_id,ciphertext,expires_at) VALUES('expired-event','expired-envelope',now()-interval '1 second');
SELECT pg_temp.check_true(public.claim_gateway_sms('synthetic-device') IS NULL,'expired queued message not dispatched');
SELECT pg_temp.check_true((SELECT ciphertext IS NULL AND status='expired' FROM public.sms_gateway_jobs WHERE event_id='expired-event'),'expired queued payload purged');
INSERT INTO public.sms_gateway_jobs(event_id,ciphertext,expires_at,status,device_id,claim_token) VALUES('unknown-event',NULL,now()-interval '1 second','claimed','synthetic-device',gen_random_uuid());
SELECT public.claim_gateway_sms('synthetic-device');
SELECT pg_temp.check_true((SELECT status='delivery_unknown' AND ciphertext IS NULL FROM public.sms_gateway_jobs WHERE event_id='unknown-event'),'ambiguous result terminal and never requeued');
RESET ROLE;
ROLLBACK;
