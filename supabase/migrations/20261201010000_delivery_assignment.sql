-- Seller assigns a registered delivery-role account; no external dispatch.
ALTER TABLE public.delivery_handoffs DROP CONSTRAINT delivery_handoffs_status_check;
ALTER TABLE public.delivery_handoffs ADD COLUMN courier_id uuid REFERENCES auth.users(id);
ALTER TABLE public.delivery_handoffs ADD CONSTRAINT delivery_handoff_assignment_state
 CHECK ((status='awaiting_dispatch' AND courier_id IS NULL) OR (status='assigned' AND courier_id IS NOT NULL));
ALTER TABLE public.delivery_handoff_events DROP CONSTRAINT delivery_handoff_events_event_type_check;
ALTER TABLE public.delivery_handoff_events ADD COLUMN courier_id uuid REFERENCES auth.users(id);
ALTER TABLE public.delivery_handoff_events ADD CONSTRAINT delivery_handoff_event_kind
 CHECK ((event_type='created' AND courier_id IS NULL) OR (event_type='assigned' AND courier_id IS NOT NULL));
CREATE POLICY delivery_courier_read ON public.delivery_handoffs FOR SELECT TO authenticated
 USING (courier_id=auth.uid() AND EXISTS (
 SELECT 1 FROM public.user_roles ur WHERE ur.user_id=auth.uid() AND ur.role='delivery'));
CREATE FUNCTION public.assign_delivery_handoff(_handoff_id uuid,_courier_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE h public.delivery_handoffs;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 SELECT d.* INTO h FROM public.delivery_handoffs d
 JOIN public.purchase_requests r ON r.id=d.request_id
 JOIN public.sellers s ON s.id=r.seller_id
 WHERE d.id=_handoff_id AND s.owner_id=auth.uid() AND s.is_verified FOR UPDATE OF d;
 IF NOT FOUND THEN RAISE EXCEPTION 'handoff not accessible'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id=_courier_id AND role='delivery')
 THEN RAISE EXCEPTION 'invalid courier'; END IF;
 IF h.status='assigned' AND h.courier_id=_courier_id THEN RETURN h.id; END IF;
 IF h.status<>'awaiting_dispatch' THEN RAISE EXCEPTION 'invalid delivery transition'; END IF;
 UPDATE public.delivery_handoffs SET status='assigned',courier_id=_courier_id WHERE id=h.id;
 INSERT INTO public.delivery_handoff_events(handoff_id,actor_id,event_type,courier_id)
 VALUES(h.id,auth.uid(),'assigned',_courier_id);
 RETURN h.id;
END $$;
REVOKE ALL ON FUNCTION public.assign_delivery_handoff(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.assign_delivery_handoff(uuid,uuid) TO authenticated;
