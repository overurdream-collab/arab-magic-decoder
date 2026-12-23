-- Service-only encrypted transient SMS queue. OTP is generated/verified by Supabase Auth.
CREATE TABLE public.sms_gateway_devices (
 id text PRIMARY KEY CHECK(length(id) BETWEEN 1 AND 100), active boolean NOT NULL DEFAULT false,
 last_seen_at timestamptz
);
CREATE TABLE public.sms_gateway_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), event_id text NOT NULL UNIQUE CHECK(length(event_id) BETWEEN 1 AND 200),
 ciphertext text CHECK(length(ciphertext)<=16000), expires_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','claimed','submitted','failed','delivery_unknown','expired')),
 device_id text REFERENCES public.sms_gateway_devices(id), claim_token uuid,
 created_at timestamptz NOT NULL DEFAULT now(), claimed_at timestamptz, acknowledged_at timestamptz,
 failure_code text CHECK(failure_code IN ('permission_required','sim_unavailable','invalid_request','dispatch_unknown','expired','decrypt_failed'))
);
CREATE INDEX sms_gateway_pending ON public.sms_gateway_jobs(created_at) WHERE status='queued';
ALTER TABLE public.sms_gateway_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_gateway_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sms_gateway_devices,public.sms_gateway_jobs FROM PUBLIC,anon,authenticated;
GRANT ALL ON public.sms_gateway_devices,public.sms_gateway_jobs TO service_role;

CREATE FUNCTION public.enqueue_gateway_sms(_event_id text,_ciphertext text,_expires_at timestamptz) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ DECLARE result uuid; BEGIN
 IF _ciphertext IS NULL OR length(_ciphertext) NOT BETWEEN 1 AND 16000 OR _expires_at IS NULL
 OR _expires_at<=now() OR _expires_at>now()+interval '3 minutes' THEN RAISE EXCEPTION 'invalid SMS envelope'; END IF;
 INSERT INTO public.sms_gateway_jobs(event_id,ciphertext,expires_at) VALUES(_event_id,_ciphertext,_expires_at)
 ON CONFLICT(event_id) DO NOTHING RETURNING id INTO result;
 IF result IS NULL THEN SELECT id INTO result FROM public.sms_gateway_jobs WHERE event_id=_event_id; END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.claim_gateway_sms(_device_id text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ DECLARE result jsonb; BEGIN
 UPDATE public.sms_gateway_devices SET last_seen_at=now() WHERE id=_device_id AND active;
 IF NOT FOUND THEN RAISE EXCEPTION 'device not active'; END IF;
 -- Claimed/ambiguous sends are never requeued automatically.
 UPDATE public.sms_gateway_jobs SET ciphertext=NULL,status=CASE WHEN status='queued' THEN 'expired' ELSE 'delivery_unknown' END
 WHERE expires_at<=now() AND status IN ('queued','claimed');
 WITH next_job AS (
  SELECT id,ciphertext FROM public.sms_gateway_jobs WHERE status='queued' AND expires_at>now() ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1
 ), claimed AS (
  UPDATE public.sms_gateway_jobs j SET status='claimed',device_id=_device_id,claim_token=gen_random_uuid(),claimed_at=now(),ciphertext=NULL
  FROM next_job n WHERE j.id=n.id RETURNING j.id,j.claim_token,j.expires_at,n.ciphertext
 ) SELECT to_jsonb(c) INTO result FROM claimed c;
 RETURN result;
END $$;

CREATE FUNCTION public.ack_gateway_sms(_device_id text,_job_id uuid,_claim_token uuid,_status text,_failure_code text DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$ DECLARE job public.sms_gateway_jobs; BEGIN
 IF _status IS NULL OR _status NOT IN ('submitted','failed','delivery_unknown') THEN RAISE EXCEPTION 'invalid SMS acknowledgement'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.sms_gateway_devices WHERE id=_device_id AND active) THEN RAISE EXCEPTION 'device not active'; END IF;
 SELECT * INTO job FROM public.sms_gateway_jobs WHERE id=_job_id AND device_id=_device_id AND claim_token=_claim_token FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'SMS job not accessible'; END IF;
 IF job.status=_status THEN RETURN true; END IF;
 IF job.status<>'claimed' THEN RAISE EXCEPTION 'SMS outcome already recorded'; END IF;
 UPDATE public.sms_gateway_jobs SET status=_status,failure_code=_failure_code,acknowledged_at=now(),ciphertext=NULL WHERE id=job.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.enqueue_gateway_sms(text,text,timestamptz),public.claim_gateway_sms(text),public.ack_gateway_sms(text,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.enqueue_gateway_sms(text,text,timestamptz),public.claim_gateway_sms(text),public.ack_gateway_sms(text,uuid,uuid,text,text) TO service_role;
