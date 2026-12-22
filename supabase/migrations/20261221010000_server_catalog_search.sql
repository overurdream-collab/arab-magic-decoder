-- Public catalog filtering happens before pagination. Explicitly publish verified,
-- active, in-stock offers only, including when a merchant searches their own data.
CREATE FUNCTION public.search_catalog_page(_filters jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=''
AS $$
DECLARE term text:=btrim(coalesce(_filters->>'q','')); pattern text;
 filter_category uuid:=nullif(_filters->>'category','')::uuid;
 filter_model uuid:=nullif(_filters->>'model','')::uuid;
 model_year integer:=nullif(_filters->>'year','')::integer;
 condition_filter text:=nullif(_filters->>'condition','');
 quality_filter text:=nullif(_filters->>'quality',''); city_filter text:=nullif(btrim(_filters->>'city'),'');
 min_price numeric:=nullif(_filters->>'minPrice','')::numeric; max_price numeric:=nullif(_filters->>'maxPrice','')::numeric;
 sort_order text:=coalesce(nullif(_filters->>'sort',''),'name');
 page_no integer:=coalesce((_filters->>'page')::integer,1); page_size integer:=coalesce((_filters->>'pageSize')::integer,24);
 offer_filtered boolean; result jsonb;
BEGIN
 IF _filters IS NULL OR jsonb_typeof(_filters)<>'object' OR length(term)>200 OR length(city_filter)>100
 OR page_no NOT BETWEEN 1 AND 10000 OR page_size NOT BETWEEN 1 AND 60
 OR model_year NOT BETWEEN 1900 AND 2100
 OR condition_filter NOT IN ('new','used') OR quality_filter NOT IN ('oem','first_grade','aftermarket','used')
 OR sort_order NOT IN ('name','price_asc','price_desc')
 OR min_price NOT BETWEEN 0 AND 1000000000000 OR max_price NOT BETWEEN 0 AND 1000000000000
 OR min_price>max_price THEN RAISE EXCEPTION 'invalid search filters'; END IF;
 pattern:='%'||replace(replace(replace(term,'\','\\'),'%','\%'),'_','\_')||'%';
 offer_filtered:=condition_filter IS NOT NULL OR quality_filter IS NOT NULL OR city_filter IS NOT NULL OR min_price IS NOT NULL OR max_price IS NOT NULL;
 WITH eligible_offers AS (
  SELECT o.part_id,o.price_yer,o.condition,o.quality_grade,o.is_active,o.stock_qty,s.city,s.name
  FROM public.seller_offers o JOIN public.sellers s ON s.id=o.seller_id
  WHERE o.is_active AND s.is_verified AND o.stock_qty>0
  AND (condition_filter IS NULL OR o.condition=condition_filter)
  AND (quality_filter IS NULL OR o.quality_grade=quality_filter)
  AND (city_filter IS NULL OR s.city=city_filter)
  AND (min_price IS NULL OR o.price_yer>=min_price) AND (max_price IS NULL OR o.price_yer<=max_price)
 ), matched AS (
  SELECT p.id,p.name_ar,p.name_en,p.oem_number,p.image_url,p.is_featured,
   CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('name_ar',c.name_ar,'icon',c.icon) END AS categories,
   coalesce(offers.items,'[]'::jsonb) AS seller_offers,offers.minimum_price
  FROM public.catalog_parts p LEFT JOIN public.categories c ON c.id=p.category_id
  LEFT JOIN LATERAL (
   SELECT jsonb_agg(jsonb_build_object('price_yer',o.price_yer,'condition',o.condition,'quality_grade',o.quality_grade,
    'is_active',o.is_active,'stock_qty',o.stock_qty,'sellers',jsonb_build_object('city',o.city,'name',o.name)) ORDER BY o.price_yer,o.name) AS items,
    min(o.price_yer) AS minimum_price FROM eligible_offers o WHERE o.part_id=p.id
  ) offers ON true
  WHERE (filter_category IS NULL OR p.category_id=filter_category)
  AND (term='' OR p.name_ar ILIKE pattern OR p.name_en ILIKE pattern OR p.oem_number ILIKE pattern
   OR EXISTS(SELECT 1 FROM unnest(p.alt_numbers) a WHERE a ILIKE pattern))
  AND (filter_model IS NULL OR EXISTS(SELECT 1 FROM public.part_fitments f WHERE f.part_id=p.id AND f.model_id=filter_model
   AND (model_year IS NULL OR (f.year_from<=model_year AND f.year_to>=model_year))))
  AND (NOT offer_filtered OR offers.items IS NOT NULL)
 ), paged AS (
  SELECT * FROM matched ORDER BY
   CASE WHEN sort_order='price_asc' THEN minimum_price END ASC NULLS LAST,
   CASE WHEN sort_order='price_desc' THEN minimum_price END DESC NULLS LAST,
   name_ar,id LIMIT page_size OFFSET (page_no-1)*page_size
 )
 SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(to_jsonb(p)-'minimum_price') FROM paged p),'[]'::jsonb),
  'total',(SELECT count(*) FROM matched),'page',page_no,'pageSize',page_size,
  'cities',coalesce((SELECT jsonb_agg(city ORDER BY city) FROM (SELECT DISTINCT s.city FROM public.sellers s
   JOIN public.seller_offers o ON o.seller_id=s.id WHERE s.is_verified AND o.is_active AND o.stock_qty>0 AND s.city<>'') cities),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.search_catalog_page(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.search_catalog_page(jsonb) TO anon,authenticated;
