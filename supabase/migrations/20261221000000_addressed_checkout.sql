-- Address book and reviewed availability checkout. No payment or delivery activation.
CREATE TABLE public.customer_addresses (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES auth.users(id),
 label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 60),
 recipient text NOT NULL CHECK (length(btrim(recipient)) BETWEEN 2 AND 120),
 phone text NOT NULL CHECK (phone ~ '^\+?[0-9]{7,20}$'),
 city text NOT NULL CHECK (length(btrim(city)) BETWEEN 2 AND 100),
 street text NOT NULL CHECK (length(btrim(street)) BETWEEN 5 AND 300),
 notes text NOT NULL DEFAULT '' CHECK (length(notes) <= 500),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.customer_addresses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_addresses FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.customer_addresses TO authenticated;
CREATE POLICY address_owner_read ON public.customer_addresses FOR SELECT TO authenticated
 USING (owner_id=auth.uid());

CREATE FUNCTION public.list_my_addresses() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$ BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(a)-'owner_id' ORDER BY created_at,id),'[]'::jsonb)
 FROM public.customer_addresses a WHERE owner_id=auth.uid());
END $$;

CREATE FUNCTION public.save_customer_address(_address jsonb, _id uuid DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$ DECLARE result uuid; BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 IF _address IS NULL OR jsonb_typeof(_address) <> 'object' THEN RAISE EXCEPTION 'invalid address'; END IF;
 IF _id IS NULL THEN
  INSERT INTO public.customer_addresses(owner_id,label,recipient,phone,city,street,notes)
  VALUES(auth.uid(),btrim(_address->>'label'),btrim(_address->>'recipient'),
   btrim(_address->>'phone'),btrim(_address->>'city'),btrim(_address->>'street'),coalesce(btrim(_address->>'notes'),''))
  RETURNING id INTO result;
 ELSE
  UPDATE public.customer_addresses SET label=btrim(_address->>'label'),recipient=btrim(_address->>'recipient'),
   phone=btrim(_address->>'phone'),city=btrim(_address->>'city'),street=btrim(_address->>'street'),
   notes=coalesce(btrim(_address->>'notes'),'') WHERE id=_id AND owner_id=auth.uid()
  RETURNING id INTO result;
  IF NOT FOUND THEN RAISE EXCEPTION 'address not accessible'; END IF;
 END IF;
 RETURN result;
END $$;

CREATE FUNCTION public.delete_customer_address(_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$ BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 DELETE FROM public.customer_addresses WHERE id=_id AND owner_id=auth.uid();
 IF NOT FOUND THEN RAISE EXCEPTION 'address not accessible'; END IF;
 RETURN true;
END $$;

CREATE TABLE public.purchase_checkouts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 buyer_id uuid NOT NULL REFERENCES auth.users(id),
 submission_id uuid NOT NULL,
 payload jsonb NOT NULL,
 address_snapshot jsonb NOT NULL,
 subtotal numeric(14,2) NOT NULL DEFAULT 0,
 request_ids uuid[] NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(buyer_id,submission_id)
);
ALTER TABLE public.purchase_checkouts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.purchase_checkouts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.purchase_checkouts TO authenticated;
CREATE POLICY checkout_owner_read ON public.purchase_checkouts FOR SELECT TO authenticated
 USING (buyer_id=auth.uid());
ALTER TABLE public.purchase_requests ADD COLUMN checkout_id uuid REFERENCES public.purchase_checkouts(id),
 ADD COLUMN address_snapshot jsonb;

CREATE FUNCTION public.quote_purchase_checkout(_offers uuid[],_quantities integer[],_address_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$
DECLARE address jsonb; lines jsonb; subtotal numeric;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 IF _offers IS NULL OR _quantities IS NULL OR cardinality(_offers) NOT BETWEEN 1 AND 20
 OR cardinality(_offers) <> cardinality(_quantities) OR array_ndims(_offers)<>1 OR array_ndims(_quantities)<>1
 OR array_lower(_offers,1)<>1 OR array_lower(_quantities,1)<>1 THEN RAISE EXCEPTION 'invalid batch'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(_offers,_quantities) x(offer_id,qty) WHERE offer_id IS NULL OR qty IS NULL OR qty NOT BETWEEN 1 AND 20)
 THEN RAISE EXCEPTION 'invalid batch item'; END IF;
 IF (SELECT count(DISTINCT x) FROM unnest(_offers) x)<>cardinality(_offers) THEN RAISE EXCEPTION 'duplicate batch offer'; END IF;
 SELECT to_jsonb(a)-'owner_id'-'created_at' INTO address FROM public.customer_addresses a WHERE id=_address_id AND owner_id=auth.uid();
 IF address IS NULL THEN RAISE EXCEPTION 'address not accessible'; END IF;
 SELECT jsonb_agg(jsonb_build_object('offerId',o.id,'quantity',x.qty,'price',o.price_yer,
  'name',p.name_ar,'seller',s.name) ORDER BY x.ord),sum(o.price_yer*x.qty) INTO lines,subtotal
 FROM unnest(_offers,_quantities) WITH ORDINALITY x(offer_id,qty,ord)
 JOIN public.seller_offers o ON o.id=x.offer_id AND o.is_active AND o.stock_qty>=x.qty
 JOIN public.sellers s ON s.id=o.seller_id AND s.is_verified
 JOIN public.catalog_parts p ON p.id=o.part_id;
 IF lines IS NULL OR jsonb_array_length(lines)<>cardinality(_offers) THEN RAISE EXCEPTION 'offer unavailable'; END IF;
 RETURN jsonb_build_object('lines',lines,'subtotal',subtotal,'address',address);
END $$;

CREATE FUNCTION public.submit_purchase_checkout(_offers uuid[],_quantities integer[],_address_id uuid,
 _prices numeric[],_expected_address jsonb,_submission_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE checkout public.purchase_checkouts; payload jsonb; quote jsonb; ids uuid[]:='{}'; item record; request_id uuid;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 IF _submission_id IS NULL OR _prices IS NULL OR cardinality(_prices) IS DISTINCT FROM cardinality(_offers)
 OR array_ndims(_prices)<>1 OR array_lower(_prices,1)<>1 THEN RAISE EXCEPTION 'invalid confirmation'; END IF;
 payload:=jsonb_build_object('offers',_offers,'quantities',_quantities,'address_id',_address_id,'prices',_prices,'address',_expected_address);
 -- A unique buyer/token row serializes retries. Everything rolls back on any item failure.
 INSERT INTO public.purchase_checkouts(buyer_id,submission_id,payload,address_snapshot)
 VALUES(auth.uid(),_submission_id,payload,'{}') ON CONFLICT(buyer_id,submission_id) DO NOTHING;
 SELECT * INTO checkout FROM public.purchase_checkouts WHERE buyer_id=auth.uid() AND submission_id=_submission_id FOR UPDATE;
 IF checkout.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'confirmation token reused'; END IF;
 IF cardinality(checkout.request_ids)>0 THEN
  RETURN jsonb_build_object('checkout_id',checkout.id,'request_ids',checkout.request_ids,'subtotal',checkout.subtotal,'address',checkout.address_snapshot);
 END IF;
 -- Keep the address and offer prices stable from recheck until request creation.
 PERFORM 1 FROM public.customer_addresses WHERE id=_address_id AND owner_id=auth.uid() FOR SHARE;
 PERFORM 1 FROM public.seller_offers WHERE id=ANY(_offers) ORDER BY id FOR UPDATE;
 PERFORM 1 FROM public.sellers WHERE id IN (SELECT seller_id FROM public.seller_offers WHERE id=ANY(_offers)) ORDER BY id FOR SHARE;
 quote:=public.quote_purchase_checkout(_offers,_quantities,_address_id);
 IF quote->'address' IS DISTINCT FROM _expected_address THEN RAISE EXCEPTION 'address changed; review again'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(quote->'lines') WITH ORDINALITY x(line,ord)
  WHERE (line->>'price')::numeric IS DISTINCT FROM _prices[ord]) THEN RAISE EXCEPTION 'price changed; review again'; END IF;
 FOR item IN SELECT * FROM unnest(_offers,_quantities) x(offer_id,qty) ORDER BY offer_id LOOP
  request_id:=public.create_purchase_request(item.offer_id,item.qty);
  UPDATE public.purchase_requests SET checkout_id=checkout.id,address_snapshot=quote->'address' WHERE id=request_id;
  ids:=array_append(ids,request_id);
 END LOOP;
 UPDATE public.purchase_checkouts SET address_snapshot=quote->'address',subtotal=(quote->>'subtotal')::numeric,request_ids=ids WHERE id=checkout.id;
 RETURN jsonb_build_object('checkout_id',checkout.id,'request_ids',ids,'subtotal',quote->'subtotal','address',quote->'address');
END $$;

-- Preserve existing return fields for old requests and expose only each participant's address snapshot.
CREATE OR REPLACE FUNCTION public.list_my_purchase_requests() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$ BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
 SELECT r.id,r.qty,r.price_yer,r.status,r.created_at,r.review_note,p.name_ar AS part_name,s.name AS seller_name,
 r.checkout_id,r.address_snapshot FROM public.purchase_requests r JOIN public.catalog_parts p ON p.id=r.part_id
 JOIN public.sellers s ON s.id=r.seller_id WHERE r.buyer_id=auth.uid() ORDER BY r.created_at DESC LIMIT 100) x);
END $$;
CREATE OR REPLACE FUNCTION public.list_seller_purchase_requests() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=''
AS $$ BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
 SELECT r.id,r.qty,r.price_yer,r.status,r.created_at,p.name_ar AS part_name,r.checkout_id,r.address_snapshot
 FROM public.purchase_requests r JOIN public.sellers s ON s.id=r.seller_id JOIN public.catalog_parts p ON p.id=r.part_id
 WHERE s.owner_id=auth.uid() AND s.is_verified ORDER BY r.created_at DESC LIMIT 100) x);
END $$;

REVOKE ALL ON FUNCTION public.list_my_addresses(),public.save_customer_address(jsonb,uuid),public.delete_customer_address(uuid),
 public.quote_purchase_checkout(uuid[],integer[],uuid),public.submit_purchase_checkout(uuid[],integer[],uuid,numeric[],jsonb,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.list_my_addresses(),public.save_customer_address(jsonb,uuid),public.delete_customer_address(uuid),
 public.quote_purchase_checkout(uuid[],integer[],uuid),public.submit_purchase_checkout(uuid[],integer[],uuid,numeric[],jsonb,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_admin_purchase_requests(_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE requests jsonb;
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 IF NOT public.is_current_user_admin() THEN RAISE EXCEPTION 'admin access required'; END IF;
 IF _status IS NOT NULL AND _status NOT IN ('requested','accepted','rejected','cancelled','fulfilled') THEN
  RAISE EXCEPTION 'invalid status';
 END IF;

 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id', x.id,
   'checkout_id', x.checkout_id,
   'address_snapshot', x.address_snapshot,
   'buyer_name', x.buyer_name,
   'part_name', x.part_name,
   'seller_name', x.seller_name,
   'qty', x.qty,
   'price_yer', x.price_yer,
   'status', x.status,
   'review_note', x.review_note,
   'created_at', x.created_at,
   'accepted_at', x.accepted_at,
   'closed_at', x.closed_at
 ) ORDER BY x.created_at DESC), '[]'::jsonb)
 INTO requests
 FROM (
  SELECT r.id, coalesce(p.full_name,'عميل') AS buyer_name, cp.name_ar AS part_name,
   s.name AS seller_name, r.qty, r.price_yer, r.status, r.review_note,
   r.created_at, r.accepted_at, r.closed_at, r.checkout_id, r.address_snapshot
  FROM public.purchase_requests r
  JOIN public.catalog_parts cp ON cp.id=r.part_id
  JOIN public.sellers s ON s.id=r.seller_id
  LEFT JOIN public.profiles p ON p.id=r.buyer_id
  WHERE _status IS NULL OR r.status=_status
  ORDER BY r.created_at DESC
  LIMIT 200
 ) x;
 RETURN requests;
END;
$$;
REVOKE ALL ON FUNCTION public.list_admin_purchase_requests(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_admin_purchase_requests(text) TO authenticated;
