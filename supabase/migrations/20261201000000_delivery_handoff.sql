-- Initial delivery handoff only: no courier dispatch, payment or stock mutation.
-- A fulfilled purchase request is a seller handoff, not proof of delivery.
CREATE TABLE public.delivery_handoffs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL UNIQUE REFERENCES public.purchase_requests(id),
 status text NOT NULL DEFAULT 'awaiting_dispatch' CHECK (status = 'awaiting_dispatch'),
 created_by uuid NOT NULL REFERENCES auth.users(id),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.delivery_handoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_handoffs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.delivery_handoffs TO authenticated;
CREATE POLICY delivery_participant_read ON public.delivery_handoffs
 FOR SELECT TO authenticated USING (
 EXISTS (SELECT 1 FROM public.purchase_requests r WHERE r.id=delivery_handoffs.request_id)
 );

CREATE TABLE public.delivery_handoff_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 handoff_id uuid NOT NULL REFERENCES public.delivery_handoffs(id),
 actor_id uuid NOT NULL REFERENCES auth.users(id),
 event_type text NOT NULL CHECK (event_type='created'),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(handoff_id,event_type)
);
ALTER TABLE public.delivery_handoff_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.delivery_handoff_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.delivery_handoff_events TO authenticated;
CREATE POLICY delivery_event_participant_read ON public.delivery_handoff_events
 FOR SELECT TO authenticated USING (
 EXISTS (SELECT 1 FROM public.delivery_handoffs h WHERE h.id=delivery_handoff_events.handoff_id)
 );

CREATE FUNCTION public.create_delivery_handoff(_request_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE req public.purchase_requests; handoff_id uuid;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 SELECT * INTO req FROM public.purchase_requests WHERE id=_request_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS (
  SELECT 1 FROM public.sellers s WHERE s.id=req.seller_id
   AND s.owner_id=auth.uid() AND s.is_verified
 ) THEN RAISE EXCEPTION 'request not accessible'; END IF;
 IF req.status <> 'fulfilled' THEN RAISE EXCEPTION 'request not fulfilled'; END IF;
 SELECT id INTO handoff_id FROM public.delivery_handoffs WHERE request_id=req.id;
 IF FOUND THEN RETURN handoff_id; END IF;
 INSERT INTO public.delivery_handoffs(request_id,created_by)
 VALUES(req.id,auth.uid()) RETURNING id INTO handoff_id;
 INSERT INTO public.delivery_handoff_events(handoff_id,actor_id,event_type)
 VALUES(handoff_id,auth.uid(),'created');
 RETURN handoff_id;
END $$;
REVOKE ALL ON FUNCTION public.create_delivery_handoff(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_delivery_handoff(uuid) TO authenticated;
