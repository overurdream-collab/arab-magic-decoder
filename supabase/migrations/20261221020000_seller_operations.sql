-- Private operational metrics and store settings. No revenue, commissions or settlement.
CREATE TABLE public.seller_settings (
 seller_id uuid PRIMARY KEY REFERENCES public.sellers(id),
 low_stock_threshold integer NOT NULL DEFAULT 5 CHECK (low_stock_threshold BETWEEN 0 AND 1000),
 opening_hours jsonb NOT NULL DEFAULT '[]'::jsonb,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.seller_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.seller_settings FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.seller_settings TO authenticated;
CREATE POLICY settings_owner_read ON public.seller_settings FOR SELECT TO authenticated USING (
 EXISTS(SELECT 1 FROM public.sellers s WHERE s.id=seller_id AND s.owner_id=auth.uid() AND s.is_verified));

CREATE FUNCTION public.get_seller_overview(_seller_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$ DECLARE seller public.sellers; threshold integer; hours jsonb; result jsonb; BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 SELECT * INTO seller FROM public.sellers WHERE id=_seller_id AND owner_id=auth.uid() AND is_verified;
 IF NOT FOUND THEN RAISE EXCEPTION 'seller not accessible'; END IF;
 SELECT low_stock_threshold,opening_hours INTO threshold,hours FROM public.seller_settings WHERE seller_id=_seller_id;
 threshold:=coalesce(threshold,5); hours:=coalesce(hours,'[]');
 SELECT jsonb_build_object(
  'offers',(SELECT count(*) FROM public.seller_offers WHERE seller_id=_seller_id),
  'active_offers',(SELECT count(*) FROM public.seller_offers WHERE seller_id=_seller_id AND is_active),
  'out_of_stock',(SELECT count(*) FROM public.seller_offers WHERE seller_id=_seller_id AND is_active AND stock_qty=0),
  'low_stock_count',(SELECT count(*) FROM public.seller_offers WHERE seller_id=_seller_id AND is_active AND stock_qty<=threshold),
  'requested',(SELECT count(*) FROM public.purchase_requests WHERE seller_id=_seller_id AND status='requested'),
  'accepted',(SELECT count(*) FROM public.purchase_requests WHERE seller_id=_seller_id AND status='accepted'),
  'fulfilled',(SELECT count(*) FROM public.purchase_requests WHERE seller_id=_seller_id AND status='fulfilled'),
  'low_stock',coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT o.id,p.name_ar,o.stock_qty FROM public.seller_offers o JOIN public.catalog_parts p ON p.id=o.part_id
   WHERE o.seller_id=_seller_id AND o.is_active AND o.stock_qty<=threshold ORDER BY o.stock_qty,o.id LIMIT 50) x),'[]'::jsonb),
  'settings',jsonb_build_object('name',seller.name,'city',seller.city,'district',coalesce(seller.district,''),'phone',coalesce(seller.phone,''),
   'low_stock_threshold',threshold,'opening_hours',hours)
 ) INTO result;
 RETURN result;
END $$;

CREATE FUNCTION public.save_seller_settings(_seller_id uuid,_settings jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$ DECLARE threshold integer:=(_settings->>'low_stock_threshold')::integer; hours jsonb:=_settings->'opening_hours'; BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 PERFORM 1 FROM public.sellers WHERE id=_seller_id AND owner_id=auth.uid() AND is_verified FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'seller not accessible'; END IF;
 IF _settings IS NULL OR jsonb_typeof(_settings)<>'object'
 OR coalesce(length(btrim(_settings->>'name')),0) NOT BETWEEN 2 AND 120
 OR coalesce(length(btrim(_settings->>'city')),0) NOT BETWEEN 2 AND 100
 OR coalesce(length(_settings->>'district'),0)>150
 OR coalesce(_settings->>'phone','') !~ '^\+?[0-9]{7,20}$'
 OR threshold IS NULL OR threshold NOT BETWEEN 0 AND 1000
 OR hours IS NULL OR jsonb_typeof(hours)<>'array' THEN RAISE EXCEPTION 'invalid seller settings'; END IF;
 IF jsonb_array_length(hours)<>7 OR
 (SELECT count(DISTINCT x->>'day') FROM jsonb_array_elements(hours) x)<>7 THEN RAISE EXCEPTION 'invalid opening hours'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(hours) x WHERE
  jsonb_typeof(x)<>'object' OR coalesce(x->>'day','') NOT IN ('0','1','2','3','4','5','6') OR
  coalesce(jsonb_typeof(x->'closed'),'')<>'boolean' OR
  coalesce(x->>'open','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' OR
  coalesce(x->>'close','') !~ '^(0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$' OR
  ((x->>'closed')::boolean=false AND x->>'open'>=x->>'close')
 ) THEN RAISE EXCEPTION 'invalid opening hours'; END IF;
 UPDATE public.sellers SET name=btrim(_settings->>'name'),city=btrim(_settings->>'city'),
 district=nullif(btrim(_settings->>'district'),''),phone=btrim(_settings->>'phone') WHERE id=_seller_id;
 INSERT INTO public.seller_settings(seller_id,low_stock_threshold,opening_hours) VALUES(_seller_id,threshold,hours)
 ON CONFLICT(seller_id) DO UPDATE SET low_stock_threshold=excluded.low_stock_threshold,opening_hours=excluded.opening_hours,updated_at=now();
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.get_seller_overview(uuid),public.save_seller_settings(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_seller_overview(uuid),public.save_seller_settings(uuid,jsonb) TO authenticated;
