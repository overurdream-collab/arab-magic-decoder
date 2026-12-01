-- Atomic submission of availability requests, not payment or stock reservation.
CREATE FUNCTION public.create_purchase_request_batch(_offers uuid[], _quantities integer[])
RETURNS uuid[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE item record; ids uuid[] := ARRAY[]::uuid[];
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 IF _offers IS NULL OR _quantities IS NULL OR
    cardinality(_offers) NOT BETWEEN 1 AND 20 OR
    cardinality(_offers) <> cardinality(_quantities) OR
    array_ndims(_offers) <> 1 OR array_ndims(_quantities) <> 1
 THEN RAISE EXCEPTION 'invalid batch'; END IF;
 IF EXISTS (SELECT 1 FROM unnest(_offers,_quantities) AS x(offer_id,qty)
   WHERE offer_id IS NULL OR qty IS NULL OR qty NOT BETWEEN 1 AND 20)
 THEN RAISE EXCEPTION 'invalid batch item'; END IF;
 IF (SELECT count(DISTINCT x) FROM unnest(_offers) AS x) <> cardinality(_offers)
 THEN RAISE EXCEPTION 'duplicate batch offer'; END IF;
 FOR item IN SELECT * FROM unnest(_offers,_quantities) AS x(offer_id,qty) ORDER BY offer_id
 LOOP
  ids := array_append(ids,public.create_purchase_request(item.offer_id,item.qty));
 END LOOP;
 RETURN ids;
END $$;
REVOKE ALL ON FUNCTION public.create_purchase_request_batch(uuid[],integer[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_purchase_request_batch(uuid[],integer[]) TO authenticated;
