-- Merchant-issued invoices. Cash belongs to the merchant or assigned courier.
-- Disabled by default: production rollout requires migration parity and approval.
CREATE TABLE public.finance_settings(id boolean PRIMARY KEY DEFAULT true CHECK(id), enabled boolean NOT NULL DEFAULT false);
INSERT INTO public.finance_settings DEFAULT VALUES;
CREATE TABLE public.finance_purchase_consents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), buyer_id uuid NOT NULL REFERENCES auth.users(id),
 seller_id uuid NOT NULL REFERENCES public.sellers(id), checkout_id uuid NOT NULL REFERENCES public.purchase_checkouts(id),
 request_ids uuid[] NOT NULL, snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.finance_terms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_id uuid NOT NULL REFERENCES public.sellers(id),
 commission_bps integer NOT NULL CHECK(commission_bps BETWEEN 500 AND 10000),
 agreement_ref text NOT NULL CHECK(length(agreement_ref) BETWEEN 3 AND 200),
 proposed_by uuid NOT NULL REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now(),
 accepted_by uuid REFERENCES auth.users(id), accepted_at timestamptz,
 CHECK((accepted_by IS NULL)=(accepted_at IS NULL))
);
CREATE TABLE public.finance_invoices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), seller_id uuid NOT NULL REFERENCES public.sellers(id),
 buyer_id uuid NOT NULL REFERENCES auth.users(id), checkout_id uuid NOT NULL REFERENCES public.purchase_checkouts(id),
 collector_kind text NOT NULL CHECK(collector_kind IN ('seller','courier')),
 collector_id uuid REFERENCES auth.users(id),
 CHECK((collector_kind='courier')=(collector_id IS NOT NULL)),
 issuer_snapshot jsonb NOT NULL, buyer_snapshot jsonb NOT NULL, address_snapshot jsonb NOT NULL,
 gross_minor bigint NOT NULL CHECK(gross_minor BETWEEN 1 AND 2000000000000000),
 net_minor bigint NOT NULL CHECK(net_minor>0), tax_minor bigint NOT NULL CHECK(tax_minor>=0),
 tax_rate_bps integer NOT NULL CHECK(tax_rate_bps BETWEEN 0 AND 10000),
 CHECK(gross_minor=net_minor+tax_minor),
 state text NOT NULL DEFAULT 'issued' CHECK(state IN ('issued','paid','delivered','void','refund_pending','refunded')),
 commission_term_id uuid REFERENCES public.finance_terms(id), commission_minor bigint CHECK(commission_minor>=0),
 commission_settled boolean NOT NULL DEFAULT false, commission_returned boolean NOT NULL DEFAULT false,
 courier_remitted boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NOT NULL REFERENCES auth.users(id)
);
CREATE TABLE public.finance_invoice_lines (
 invoice_id uuid NOT NULL REFERENCES public.finance_invoices(id), request_id uuid NOT NULL UNIQUE REFERENCES public.purchase_requests(id),
 purchase_consent_id uuid NOT NULL REFERENCES public.finance_purchase_consents(id),
 part_id uuid NOT NULL, name_ar text NOT NULL, oem_number text NOT NULL,
 qty integer NOT NULL CHECK(qty BETWEEN 1 AND 20), unit_minor bigint NOT NULL CHECK(unit_minor>0),
 PRIMARY KEY(invoice_id,request_id)
);
CREATE SEQUENCE public.finance_document_number;
CREATE TABLE public.finance_documents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), document_no text NOT NULL UNIQUE,
 invoice_id uuid REFERENCES public.finance_invoices(id), seller_id uuid NOT NULL REFERENCES public.sellers(id),
 kind text NOT NULL CHECK(kind IN ('invoice','receipt','delivery_note','courier_remittance','commission_accrual','commission_settlement','credit_note','refund_voucher','commission_refund','case_request','case_rejection')),
 payload jsonb NOT NULL, external_ref text, cash_scope text,
 CHECK(CASE WHEN kind IN ('receipt','courier_remittance','commission_settlement','refund_voucher','commission_refund')
 THEN external_ref IS NOT NULL AND cash_scope IS NOT NULL ELSE external_ref IS NULL AND cash_scope IS NULL END),
 created_by uuid NOT NULL REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX finance_cash_reference ON public.finance_documents(cash_scope,lower(external_ref))
 WHERE kind IN ('receipt','courier_remittance','commission_settlement','refund_voucher','commission_refund');
CREATE TABLE public.finance_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), invoice_id uuid NOT NULL REFERENCES public.finance_invoices(id),
 reason text NOT NULL, created_by uuid NOT NULL REFERENCES auth.users(id), created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','approved','rejected'))
);
CREATE UNIQUE INDEX finance_open_case ON public.finance_cases(invoice_id) WHERE state='requested';
CREATE TABLE public.finance_stock_returns (
 document_id uuid NOT NULL REFERENCES public.finance_documents(id), request_id uuid NOT NULL UNIQUE REFERENCES public.purchase_requests(id),
 offer_id uuid NOT NULL REFERENCES public.seller_offers(id), qty integer NOT NULL CHECK(qty>0), PRIMARY KEY(document_id,request_id)
);
CREATE TABLE public.finance_journals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), document_id uuid NOT NULL REFERENCES public.finance_documents(id),
 book text NOT NULL CHECK(book IN ('seller','courier','platform')), owner_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(document_id,book,owner_id)
);
CREATE TABLE public.finance_entries (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, journal_id uuid NOT NULL REFERENCES public.finance_journals(id),
 account text NOT NULL CHECK(account IN ('cash','buyer_receivable','courier_receivable','pending_sales','sales','tax_payable','merchant_payable','platform_payable','commission_expense','seller_receivable','commission_revenue','buyer_refund_payable','seller_refund_payable','platform_refund_receivable')),
 debit_minor bigint NOT NULL DEFAULT 0 CHECK(debit_minor>=0), credit_minor bigint NOT NULL DEFAULT 0 CHECK(credit_minor>=0),
 CHECK((debit_minor>0 AND credit_minor=0) OR (credit_minor>0 AND debit_minor=0))
);
CREATE TABLE public.finance_commands (
 id uuid PRIMARY KEY, actor_id uuid NOT NULL REFERENCES auth.users(id), kind text NOT NULL, payload jsonb NOT NULL,
 result_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);

-- Access is through checked RPCs; neither browser clients nor service-role clients
-- can insert a posting or mutate a financial document directly.
DO $$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['finance_settings','finance_purchase_consents','finance_terms','finance_invoices','finance_invoice_lines','finance_documents','finance_cases','finance_stock_returns','finance_journals','finance_entries','finance_commands'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',n);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',n);
 END LOOP;
END $$;
REVOKE ALL ON SEQUENCE public.finance_document_number,public.finance_entries_id_seq FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.finance_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'financial records are immutable; use a linked corrective document'; END $$;
DO $$ DECLARE n text; BEGIN
 FOREACH n IN ARRAY ARRAY['finance_purchase_consents','finance_invoice_lines','finance_documents','finance_stock_returns','finance_journals','finance_entries','finance_commands'] LOOP
  EXECUTE format('CREATE TRIGGER finance_immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.finance_immutable()',n);
 END LOOP;
END $$;

CREATE FUNCTION public.finance_balance_check() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j uuid; BEGIN
 IF TG_TABLE_NAME='finance_journals' THEN j:=NEW.id; ELSE j:=NEW.journal_id; END IF;
 IF (SELECT count(*)<2 OR coalesce(sum(debit_minor),0)<>coalesce(sum(credit_minor),0)
     FROM public.finance_entries WHERE journal_id=j) THEN RAISE EXCEPTION 'unbalanced financial journal'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER finance_balanced_journal AFTER INSERT ON public.finance_journals
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.finance_balance_check();
CREATE CONSTRAINT TRIGGER finance_balanced_entries AFTER INSERT ON public.finance_entries
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.finance_balance_check();

CREATE FUNCTION public.finance_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND public.is_current_user_admin()
$$;
CREATE FUNCTION public.finance_seller(_seller uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.sellers WHERE id=_seller AND owner_id=auth.uid() AND is_verified)
$$;
CREATE FUNCTION public.finance_courier(_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND _user=auth.uid() AND EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_user AND role='delivery')
$$;
CREATE FUNCTION public.finance_require_enabled() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 IF NOT (SELECT enabled FROM public.finance_settings WHERE id) THEN RAISE EXCEPTION 'finance is not enabled'; END IF;
END $$;
CREATE FUNCTION public.finance_text(_value text,_max integer DEFAULT 500) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF _value IS NULL OR length(btrim(_value)) NOT BETWEEN 3 AND _max
 OR _value ~ '[[:cntrl:]]' OR _value ~ U&'[\202A-\202E\2066-\2069]' THEN RAISE EXCEPTION 'invalid financial reference or text'; END IF;
 RETURN btrim(_value);
END $$;
CREATE FUNCTION public.finance_begin(_id uuid,_kind text,_payload jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c public.finance_commands; BEGIN
 PERFORM public.finance_require_enabled();
 IF _id IS NULL OR _payload IS NULL OR octet_length(_payload::text)>16000 THEN RAISE EXCEPTION 'invalid financial command'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(_id::text,0));
 SELECT * INTO c FROM public.finance_commands WHERE id=_id;
 IF FOUND THEN
  IF c.actor_id<>auth.uid() OR c.kind<>_kind OR c.payload<>_payload THEN RAISE EXCEPTION 'financial command already used'; END IF;
  RETURN c.result_id;
 END IF;
 RETURN NULL;
END $$;
CREATE FUNCTION public.finance_name(_value text) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$ BEGIN
 IF _value IS NULL OR length(btrim(_value)) NOT BETWEEN 1 AND 120 OR _value ~ '[[:cntrl:]]' OR _value ~ U&'[\202A-\202E\2066-\2069]'
 THEN RAISE EXCEPTION 'invalid financial party name'; END IF;
 RETURN btrim(_value);
END $$;
CREATE FUNCTION public.finance_finish(_id uuid,_kind text,_payload jsonb,_result uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO public.finance_commands(id,actor_id,kind,payload,result_id) VALUES(_id,auth.uid(),_kind,_payload,_result);
 RETURN _result;
END $$;
CREATE FUNCTION public.finance_doc(_invoice uuid,_seller uuid,_kind text,_payload jsonb,_ref text DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid; scope text; i public.finance_invoices; BEGIN
 IF _kind IN ('receipt','courier_remittance','commission_settlement','refund_voucher','commission_refund') THEN
  SELECT * INTO i FROM public.finance_invoices WHERE id=_invoice;
  scope:=CASE WHEN _kind IN ('commission_settlement','commission_refund') THEN 'platform'
    WHEN _kind='courier_remittance' OR (i.collector_kind='courier' AND NOT i.courier_remitted) THEN 'courier:'||i.collector_id::text
    ELSE 'seller:'||_seller::text END;
 END IF;
 INSERT INTO public.finance_documents(invoice_id,seller_id,kind,payload,external_ref,cash_scope,created_by,document_no)
 VALUES(_invoice,_seller,_kind,_payload||jsonb_build_object('recorded_by_name',public.finance_name(coalesce((SELECT nullif(btrim(full_name),'') FROM public.profiles WHERE id=auth.uid()),'مستخدم مخول'))),_ref,scope,auth.uid(),upper(_kind)||'-'||lpad(nextval('public.finance_document_number')::text,10,'0')) RETURNING id INTO result;
 RETURN result;
END $$;
CREATE FUNCTION public.finance_post(_doc uuid,_book text,_owner uuid,_entries jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE j uuid; BEGIN
 INSERT INTO public.finance_journals(document_id,book,owner_id) VALUES(_doc,_book,_owner) RETURNING id INTO j;
 INSERT INTO public.finance_entries(journal_id,account,debit_minor,credit_minor)
 SELECT j,x.account,x.debit,x.credit FROM jsonb_to_recordset(_entries) AS x(account text,debit bigint,credit bigint) WHERE x.debit>0 OR x.credit>0;
 IF (SELECT count(*)<2 OR sum(debit_minor)<>sum(credit_minor) FROM public.finance_entries WHERE journal_id=j)
 THEN RAISE EXCEPTION 'unbalanced financial journal'; END IF;
END $$;
CREATE FUNCTION public.finance_pair(_debit text,_credit text,_amount bigint) RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT jsonb_build_array(jsonb_build_object('account',_debit,'debit',_amount,'credit',0),jsonb_build_object('account',_credit,'debit',0,'credit',_amount))
$$;

-- Protect the original request's agreed quantities/prices and the cancellation path
-- once an invoice exists. Reversal RPCs change invoice state before cancellation.
CREATE FUNCTION public.finance_request_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE state text; BEGIN
 SELECT i.state INTO state FROM public.finance_invoice_lines l JOIN public.finance_invoices i ON i.id=l.invoice_id WHERE l.request_id=OLD.id;
 IF FOUND THEN
  IF ROW(NEW.qty,NEW.price_yer,NEW.buyer_id,NEW.seller_id,NEW.offer_id,NEW.part_id,NEW.address_snapshot)
     IS DISTINCT FROM ROW(OLD.qty,OLD.price_yer,OLD.buyer_id,OLD.seller_id,OLD.offer_id,OLD.part_id,OLD.address_snapshot)
  THEN RAISE EXCEPTION 'invoiced request is immutable'; END IF;
  IF NEW.status IN ('cancelled','rejected') AND NEW.status IS DISTINCT FROM OLD.status AND state NOT IN ('void','refund_pending','refunded')
  THEN RAISE EXCEPTION 'invoiced request requires a financial cancellation case'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finance_request_guard BEFORE UPDATE ON public.purchase_requests FOR EACH ROW EXECUTE FUNCTION public.finance_request_guard();

CREATE FUNCTION public.finance_consented(_request uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.purchase_requests r JOIN public.finance_purchase_consents c
 ON c.buyer_id=r.buyer_id AND c.seller_id=r.seller_id AND c.checkout_id=r.checkout_id
 WHERE r.id=_request AND c.snapshot @> jsonb_build_array(jsonb_build_object('request_id',r.id,'qty',r.qty,'price_yer',r.price_yer,'address',r.address_snapshot)))
$$;
CREATE FUNCTION public.finance_confirm_purchase(_request_ids uuid[],_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.purchase_requests; result uuid; snap jsonb; p jsonb:=jsonb_build_object('requests',_request_ids); BEGIN
 result:=public.finance_begin(_command_id,'purchase_consent',p); IF result IS NOT NULL THEN RETURN result; END IF;
 IF cardinality(_request_ids) IS NULL OR cardinality(_request_ids) NOT BETWEEN 1 AND 100
 OR (SELECT count(DISTINCT x) FROM unnest(_request_ids) x)<>cardinality(_request_ids) THEN RAISE EXCEPTION 'invalid purchase confirmation'; END IF;
 PERFORM q.id FROM public.purchase_requests q WHERE q.id=ANY(_request_ids) ORDER BY q.id FOR UPDATE;
 SELECT * INTO r FROM public.purchase_requests WHERE id=_request_ids[1];
 IF NOT FOUND OR r.buyer_id<>auth.uid() OR r.checkout_id IS NULL OR r.address_snapshot IS NULL OR
 (SELECT count(*) FROM public.purchase_requests q WHERE q.id=ANY(_request_ids) AND q.buyer_id=auth.uid() AND q.seller_id=r.seller_id AND q.checkout_id=r.checkout_id
 AND q.address_snapshot=r.address_snapshot AND q.status IN ('accepted','fulfilled') AND NOT EXISTS(SELECT 1 FROM public.finance_invoice_lines l WHERE l.request_id=q.id))<>cardinality(_request_ids)
 THEN RAISE EXCEPTION 'purchase confirmation requires own accepted addressed requests'; END IF;
 SELECT jsonb_agg(jsonb_build_object('request_id',q.id,'qty',q.qty,'price_yer',q.price_yer,'address',q.address_snapshot) ORDER BY q.id) INTO snap FROM public.purchase_requests q WHERE q.id=ANY(_request_ids);
 INSERT INTO public.finance_purchase_consents(buyer_id,seller_id,checkout_id,request_ids,snapshot) VALUES(auth.uid(),r.seller_id,r.checkout_id,_request_ids,snap) RETURNING id INTO result;
 RETURN public.finance_finish(_command_id,'purchase_consent',p,result);
END $$;

CREATE FUNCTION public.finance_propose_terms(_seller_id uuid,_commission_bps integer,_agreement_ref text,_command_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p jsonb:=jsonb_build_object('seller',_seller_id,'bps',_commission_bps,'agreement',_agreement_ref); result uuid; BEGIN
 IF NOT public.finance_admin() THEN RAISE EXCEPTION 'financial administration required'; END IF;
 result:=public.finance_begin(_command_id,'terms',p); IF result IS NOT NULL THEN RETURN result; END IF;
 IF _commission_bps IS NULL OR _commission_bps NOT BETWEEN 500 AND 10000 OR NOT EXISTS(SELECT 1 FROM public.sellers WHERE id=_seller_id AND is_verified)
 THEN RAISE EXCEPTION 'invalid merchant agreement'; END IF;
 INSERT INTO public.finance_terms(seller_id,commission_bps,agreement_ref,proposed_by)
 VALUES(_seller_id,_commission_bps,public.finance_text(_agreement_ref,200),auth.uid()) RETURNING id INTO result;
 RETURN public.finance_finish(_command_id,'terms',p,result);
END $$;
CREATE FUNCTION public.finance_accept_terms(_terms_id uuid,_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE t public.finance_terms; p jsonb:=jsonb_build_object('terms',_terms_id); result uuid; BEGIN
 result:=public.finance_begin(_command_id,'accept_terms',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO t FROM public.finance_terms WHERE id=_terms_id FOR UPDATE;
 IF NOT FOUND OR NOT public.finance_seller(t.seller_id) OR t.accepted_at IS NOT NULL THEN RAISE EXCEPTION 'agreement not available for acceptance'; END IF;
 UPDATE public.finance_terms SET accepted_by=auth.uid(),accepted_at=clock_timestamp() WHERE id=t.id;
 RETURN public.finance_finish(_command_id,'accept_terms',p,t.id);
END $$;

-- Customer cancellation must lead to the linked financial case once invoiced.
CREATE OR REPLACE FUNCTION public.list_my_purchase_requests() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
 SELECT r.id,r.qty,r.price_yer,r.status,r.created_at,r.review_note,p.name_ar AS part_name,s.name AS seller_name,
 r.checkout_id,r.address_snapshot,l.invoice_id AS finance_invoice_id,
 (SELECT d.id FROM public.finance_documents d WHERE d.invoice_id=l.invoice_id AND d.kind='invoice') AS finance_document_id
 FROM public.purchase_requests r JOIN public.catalog_parts p ON p.id=r.part_id JOIN public.sellers s ON s.id=r.seller_id
 LEFT JOIN public.finance_invoice_lines l ON l.request_id=r.id
 WHERE r.buyer_id=auth.uid() ORDER BY r.created_at DESC LIMIT 100) x);
END $$;
CREATE FUNCTION public.finance_terms_guard() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'financial agreement is immutable'; END IF;
 IF OLD.accepted_at IS NOT NULL OR NEW.accepted_by IS DISTINCT FROM auth.uid() OR NEW.accepted_at IS NULL
 OR ROW(NEW.id,NEW.seller_id,NEW.commission_bps,NEW.agreement_ref,NEW.proposed_by,NEW.created_at)
 IS DISTINCT FROM ROW(OLD.id,OLD.seller_id,OLD.commission_bps,OLD.agreement_ref,OLD.proposed_by,OLD.created_at)
 THEN RAISE EXCEPTION 'financial agreement is immutable'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER finance_terms_guard BEFORE UPDATE OR DELETE ON public.finance_terms FOR EACH ROW EXECUTE FUNCTION public.finance_terms_guard();

CREATE FUNCTION public.finance_issue_invoice(_request_ids uuid[],_issuer jsonb,_tax_rate_bps integer,_collector_kind text,_collector_id uuid,_command_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r public.purchase_requests; inv uuid; result uuid; gross bigint; net bigint; snapshot jsonb; items jsonb;
 p jsonb:=jsonb_build_object('requests',_request_ids,'issuer',_issuer,'tax_bps',_tax_rate_bps,'collector_kind',_collector_kind,'collector',_collector_id);
BEGIN
 result:=public.finance_begin(_command_id,'invoice',p); IF result IS NOT NULL THEN RETURN result; END IF;
 IF cardinality(_request_ids) IS NULL OR cardinality(_request_ids) NOT BETWEEN 1 AND 100
 OR (SELECT count(DISTINCT x) FROM unnest(_request_ids) x)<>cardinality(_request_ids)
 OR _tax_rate_bps IS NULL OR _tax_rate_bps NOT BETWEEN 0 AND 10000
 OR _collector_kind IS NULL OR _collector_kind NOT IN ('seller','courier')
 OR (_collector_kind='courier')<>(_collector_id IS NOT NULL) THEN RAISE EXCEPTION 'invalid invoice inputs'; END IF;
 PERFORM q.id FROM public.purchase_requests q WHERE q.id=ANY(_request_ids) ORDER BY q.id FOR UPDATE;
 SELECT * INTO r FROM public.purchase_requests WHERE id=_request_ids[1];
 IF NOT FOUND OR NOT(public.finance_admin() OR public.finance_seller(r.seller_id)) THEN RAISE EXCEPTION 'merchant invoice not accessible'; END IF;
 IF r.checkout_id IS NULL OR r.address_snapshot IS NULL OR
 (SELECT count(*) FROM public.purchase_requests q WHERE q.id=ANY(_request_ids) AND q.seller_id=r.seller_id AND q.buyer_id=r.buyer_id
  AND q.checkout_id=r.checkout_id AND q.address_snapshot=r.address_snapshot AND q.status IN ('accepted','fulfilled')
  AND NOT EXISTS(SELECT 1 FROM public.finance_invoice_lines l WHERE l.request_id=q.id))<>cardinality(_request_ids)
 THEN RAISE EXCEPTION 'invoice requires accepted, addressed and uninvoiced requests from one merchant checkout'; END IF;
 IF EXISTS(SELECT 1 FROM public.purchase_requests q WHERE q.id=ANY(_request_ids) AND NOT public.finance_consented(q.id))
 THEN RAISE EXCEPTION 'buyer purchase confirmation required before invoice'; END IF;
 IF _collector_kind='courier' AND NOT EXISTS(SELECT 1 FROM public.user_roles WHERE user_id=_collector_id AND role='delivery')
 THEN RAISE EXCEPTION 'assigned collector is not a courier'; END IF;
 -- The buyer's already agreed price is GROSS. Tax is extracted, never added later.
 snapshot:=jsonb_build_object('name',public.finance_text(_issuer->>'name',120),'address',public.finance_text(_issuer->>'address',300),
  'registration',public.finance_text(_issuer->>'registration',100),'tax_statement',public.finance_text(_issuer->>'tax_statement',300),
  'tax_id',coalesce(_issuer->>'tax_id',''));
 IF length(snapshot->>'tax_id')>100 OR (_tax_rate_bps>0 AND length(btrim(snapshot->>'tax_id'))<3) THEN RAISE EXCEPTION 'tax identification required'; END IF;
 IF length(snapshot->>'tax_id')>0 THEN snapshot:=jsonb_set(snapshot,'{tax_id}',to_jsonb(public.finance_text(snapshot->>'tax_id',100))); END IF;
 SELECT round(sum(q.qty*q.price_yer)*100)::bigint INTO gross FROM public.purchase_requests q WHERE q.id=ANY(_request_ids);
 net:=round(gross::numeric*10000/(10000+_tax_rate_bps));
 INSERT INTO public.finance_invoices(seller_id,buyer_id,checkout_id,collector_kind,collector_id,issuer_snapshot,buyer_snapshot,address_snapshot,gross_minor,net_minor,tax_minor,tax_rate_bps,created_by)
 VALUES(r.seller_id,r.buyer_id,r.checkout_id,_collector_kind,_collector_id,snapshot,
  jsonb_build_object('name',public.finance_name(coalesce((SELECT nullif(btrim(full_name),'') FROM public.profiles WHERE id=r.buyer_id),r.address_snapshot->>'recipient','عميل'))),r.address_snapshot,gross,net,gross-net,_tax_rate_bps,auth.uid()) RETURNING id INTO inv;
 INSERT INTO public.finance_invoice_lines(invoice_id,request_id,purchase_consent_id,part_id,name_ar,oem_number,qty,unit_minor)
 SELECT inv,q.id,(SELECT pc.id FROM public.finance_purchase_consents pc WHERE pc.buyer_id=q.buyer_id AND pc.seller_id=q.seller_id AND pc.checkout_id=q.checkout_id
  AND pc.snapshot @> jsonb_build_array(jsonb_build_object('request_id',q.id,'qty',q.qty,'price_yer',q.price_yer,'address',q.address_snapshot)) ORDER BY pc.created_at DESC,pc.id DESC LIMIT 1),
  q.part_id,c.name_ar,c.oem_number,q.qty,round(q.price_yer*100)::bigint FROM public.purchase_requests q JOIN public.catalog_parts c ON c.id=q.part_id WHERE q.id=ANY(_request_ids);
 SELECT jsonb_agg(to_jsonb(l)-'invoice_id' ORDER BY l.request_id) INTO items FROM public.finance_invoice_lines l WHERE invoice_id=inv;
 result:=public.finance_doc(inv,r.seller_id,'invoice',jsonb_build_object('issuer',snapshot,'buyer',(SELECT buyer_snapshot FROM public.finance_invoices WHERE id=inv),
  'address',r.address_snapshot,'items',items,'currency','YER','gross_minor',gross::text,'net_minor',net::text,'tax_minor',(gross-net)::text,'tax_rate_bps',_tax_rate_bps,'prices_include_tax',true));
 PERFORM public.finance_post(result,'seller',r.seller_id,jsonb_build_array(
  jsonb_build_object('account','buyer_receivable','debit',gross,'credit',0),
  jsonb_build_object('account','pending_sales','debit',0,'credit',net),
  jsonb_build_object('account','tax_payable','debit',0,'credit',gross-net)));
 RETURN public.finance_finish(_command_id,'invoice',p,result);
END $$;

CREATE FUNCTION public.finance_record_collection(_invoice_id uuid,_amount_minor bigint,_reference text,_command_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.finance_invoices; result uuid; p jsonb:=jsonb_build_object('invoice',_invoice_id,'amount',_amount_minor,'reference',_reference); BEGIN
 result:=public.finance_begin(_command_id,'collection',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO i FROM public.finance_invoices WHERE id=_invoice_id FOR UPDATE;
 IF NOT FOUND OR NOT(public.finance_admin() OR (i.collector_kind='seller' AND public.finance_seller(i.seller_id))
  OR (i.collector_kind='courier' AND public.finance_courier(i.collector_id))) THEN RAISE EXCEPTION 'collection not accessible to this actor'; END IF;
 IF i.state<>'issued' OR _amount_minor IS NULL OR _amount_minor<>i.gross_minor
 OR EXISTS(SELECT 1 FROM public.finance_cases WHERE invoice_id=i.id AND state='requested') THEN RAISE EXCEPTION 'collection requires the exact outstanding invoice total and no pending case'; END IF;
 result:=public.finance_doc(i.id,i.seller_id,'receipt',jsonb_build_object('amount_minor',_amount_minor::text,'currency','YER','collector_kind',i.collector_kind,'collector_id',i.collector_id,'manual_cash_confirmation',true),public.finance_text(_reference,120));
 PERFORM public.finance_post(result,'seller',i.seller_id,public.finance_pair(CASE i.collector_kind WHEN 'seller' THEN 'cash' ELSE 'courier_receivable' END,'buyer_receivable',i.gross_minor));
 IF i.collector_kind='courier' THEN PERFORM public.finance_post(result,'courier',i.collector_id,public.finance_pair('cash','merchant_payable',i.gross_minor)); END IF;
 UPDATE public.finance_invoices SET state='paid' WHERE id=i.id;
 RETURN public.finance_finish(_command_id,'collection',p,result);
END $$;

CREATE FUNCTION public.finance_confirm_delivery(_invoice_id uuid,_proof text,_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.finance_invoices; result uuid; p jsonb:=jsonb_build_object('invoice',_invoice_id,'proof',_proof); BEGIN
 result:=public.finance_begin(_command_id,'delivery',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO i FROM public.finance_invoices WHERE id=_invoice_id FOR UPDATE;
 IF NOT FOUND OR NOT(public.finance_admin() OR i.buyer_id=auth.uid()) THEN RAISE EXCEPTION 'delivery confirmation requires the buyer or administration'; END IF;
 IF i.state<>'paid' OR EXISTS(SELECT 1 FROM public.finance_invoice_lines l JOIN public.purchase_requests r ON r.id=l.request_id WHERE l.invoice_id=i.id AND r.status<>'fulfilled')
 OR EXISTS(SELECT 1 FROM public.finance_cases WHERE invoice_id=i.id AND state='requested') THEN RAISE EXCEPTION 'delivery requires collection, seller preparation and no pending case'; END IF;
 result:=public.finance_doc(i.id,i.seller_id,'delivery_note',jsonb_build_object('proof',public.finance_text(_proof,300),'buyer_confirmed',i.buyer_id=auth.uid()));
 PERFORM public.finance_post(result,'seller',i.seller_id,public.finance_pair('pending_sales','sales',i.net_minor));
 UPDATE public.finance_invoices SET state='delivered' WHERE id=i.id;
 RETURN public.finance_finish(_command_id,'delivery',p,result);
END $$;

CREATE FUNCTION public.finance_remit_courier(_invoice_id uuid,_reference text,_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.finance_invoices; result uuid; p jsonb:=jsonb_build_object('invoice',_invoice_id,'reference',_reference); BEGIN
 result:=public.finance_begin(_command_id,'courier_remittance',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO i FROM public.finance_invoices WHERE id=_invoice_id FOR UPDATE;
 IF NOT FOUND OR NOT(public.finance_admin() OR public.finance_seller(i.seller_id)) THEN RAISE EXCEPTION 'merchant receipt confirmation required'; END IF;
 IF i.collector_kind<>'courier' OR i.courier_remitted OR i.state NOT IN ('paid','delivered')
 OR EXISTS(SELECT 1 FROM public.finance_cases WHERE invoice_id=i.id AND state='requested') THEN RAISE EXCEPTION 'courier remittance not available'; END IF;
 result:=public.finance_doc(i.id,i.seller_id,'courier_remittance',jsonb_build_object('amount_minor',i.gross_minor::text,'courier_id',i.collector_id,'currency','YER','receiver_confirmed',true),public.finance_text(_reference,120));
 PERFORM public.finance_post(result,'seller',i.seller_id,public.finance_pair('cash','courier_receivable',i.gross_minor));
 PERFORM public.finance_post(result,'courier',i.collector_id,public.finance_pair('merchant_payable','cash',i.gross_minor));
 UPDATE public.finance_invoices SET courier_remitted=true WHERE id=i.id;
 RETURN public.finance_finish(_command_id,'courier_remittance',p,result);
END $$;

CREATE FUNCTION public.finance_accrue_commission(_invoice_id uuid,_terms_id uuid,_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.finance_invoices; t public.finance_terms; fee bigint; result uuid;
 p jsonb:=jsonb_build_object('invoice',_invoice_id,'terms',_terms_id); BEGIN
 result:=public.finance_begin(_command_id,'commission',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO i FROM public.finance_invoices WHERE id=_invoice_id FOR UPDATE;
 IF NOT FOUND OR NOT(public.finance_admin() OR public.finance_seller(i.seller_id)) THEN RAISE EXCEPTION 'invoice not accessible'; END IF;
 SELECT * INTO t FROM public.finance_terms WHERE id=_terms_id;
 IF NOT FOUND OR t.seller_id<>i.seller_id OR t.accepted_at IS NULL OR i.state<>'delivered' OR i.commission_minor IS NOT NULL
 OR t.id<>(SELECT id FROM public.finance_terms WHERE seller_id=i.seller_id AND accepted_at IS NOT NULL ORDER BY accepted_at DESC,id DESC LIMIT 1)
 OR EXISTS(SELECT 1 FROM public.finance_cases WHERE invoice_id=i.id AND state='requested') THEN RAISE EXCEPTION 'commission requires delivery and an accepted merchant agreement'; END IF;
 fee:=round(i.net_minor::numeric*t.commission_bps/10000);
 result:=public.finance_doc(i.id,i.seller_id,'commission_accrual',jsonb_build_object('terms_id',t.id,'agreement_ref',t.agreement_ref,
  'commission_bps',t.commission_bps,'basis_minor',i.net_minor::text,'amount_minor',fee::text,'currency','YER'));
 IF fee>0 THEN
  PERFORM public.finance_post(result,'seller',i.seller_id,public.finance_pair('commission_expense','platform_payable',fee));
  PERFORM public.finance_post(result,'platform','00000000-0000-0000-0000-000000000000',public.finance_pair('seller_receivable','commission_revenue',fee));
 END IF;
 UPDATE public.finance_invoices SET commission_term_id=t.id,commission_minor=fee,commission_settled=(fee=0) WHERE id=i.id;
 RETURN public.finance_finish(_command_id,'commission',p,result);
END $$;

CREATE FUNCTION public.finance_settle_commission(_invoice_id uuid,_reference text,_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.finance_invoices; result uuid; p jsonb:=jsonb_build_object('invoice',_invoice_id,'reference',_reference); BEGIN
 IF NOT public.finance_admin() THEN RAISE EXCEPTION 'platform receipt confirmation requires financial administration'; END IF;
 result:=public.finance_begin(_command_id,'commission_settlement',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO i FROM public.finance_invoices WHERE id=_invoice_id FOR UPDATE;
 IF NOT FOUND OR i.state<>'delivered' OR i.commission_minor IS NULL OR i.commission_minor=0 OR i.commission_settled
 OR (i.collector_kind='courier' AND NOT i.courier_remitted)
 OR EXISTS(SELECT 1 FROM public.finance_cases WHERE invoice_id=i.id AND state='requested') THEN RAISE EXCEPTION 'commission settlement not available'; END IF;
 result:=public.finance_doc(i.id,i.seller_id,'commission_settlement',jsonb_build_object('amount_minor',i.commission_minor::text,'currency','YER','platform_receipt_confirmed',true),public.finance_text(_reference,120));
 PERFORM public.finance_post(result,'seller',i.seller_id,public.finance_pair('platform_payable','cash',i.commission_minor));
 PERFORM public.finance_post(result,'platform','00000000-0000-0000-0000-000000000000',public.finance_pair('cash','seller_receivable',i.commission_minor));
 UPDATE public.finance_invoices SET commission_settled=true WHERE id=i.id;
 RETURN public.finance_finish(_command_id,'commission_settlement',p,result);
END $$;

CREATE FUNCTION public.finance_request_case(_invoice_id uuid,_reason text,_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.finance_invoices; result uuid; c uuid; p jsonb:=jsonb_build_object('invoice',_invoice_id,'reason',_reason); BEGIN
 result:=public.finance_begin(_command_id,'case',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO i FROM public.finance_invoices WHERE id=_invoice_id FOR UPDATE;
 IF NOT FOUND OR NOT(public.finance_admin() OR i.buyer_id=auth.uid() OR public.finance_seller(i.seller_id)) THEN RAISE EXCEPTION 'invoice case not accessible'; END IF;
 IF i.state NOT IN ('issued','paid','delivered') THEN RAISE EXCEPTION 'invoice already reversed'; END IF;
 INSERT INTO public.finance_cases(invoice_id,reason,created_by) VALUES(i.id,public.finance_text(_reason),auth.uid()) RETURNING id INTO c;
 result:=public.finance_doc(i.id,i.seller_id,'case_request',jsonb_build_object('case_id',c,'reason',public.finance_text(_reason),'invoice_state',i.state));
 RETURN public.finance_finish(_command_id,'case',p,result);
END $$;

CREATE FUNCTION public.finance_decide_case(_case_id uuid,_approve boolean,_restock boolean,_reason text,_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.finance_invoices; c public.finance_cases; result uuid; line record; seller_entries jsonb; platform_entries jsonb:='[]'; new_state text;
 p jsonb:=jsonb_build_object('case',_case_id,'approve',_approve,'restock',_restock,'reason',_reason); BEGIN
 IF NOT public.finance_admin() THEN RAISE EXCEPTION 'financial administration required'; END IF;
 result:=public.finance_begin(_command_id,'case_decision',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO c FROM public.finance_cases WHERE id=_case_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'case not accessible'; END IF;
 SELECT * INTO i FROM public.finance_invoices WHERE id=c.invoice_id FOR UPDATE;
 SELECT * INTO c FROM public.finance_cases WHERE id=_case_id FOR UPDATE;
 IF c.state<>'requested' OR i.state NOT IN ('issued','paid','delivered') OR _approve IS NULL OR _restock IS NULL THEN RAISE EXCEPTION 'case decision not available'; END IF;
 PERFORM public.finance_text(_reason);
 IF NOT _approve THEN
  result:=public.finance_doc(i.id,i.seller_id,'case_rejection',jsonb_build_object('case_id',c.id,'reason',_reason));
  UPDATE public.finance_cases SET state='rejected' WHERE id=c.id;
 ELSE
  new_state:=CASE i.state WHEN 'issued' THEN 'void' ELSE 'refund_pending' END;
  IF i.state IN ('issued','paid') THEN
   seller_entries:=jsonb_build_array(jsonb_build_object('account','pending_sales','debit',i.net_minor,'credit',0),
    jsonb_build_object('account','tax_payable','debit',i.tax_minor,'credit',0),
    jsonb_build_object('account',CASE i.state WHEN 'issued' THEN 'buyer_receivable' ELSE 'buyer_refund_payable' END,'debit',0,'credit',i.gross_minor));
  ELSE
   seller_entries:=jsonb_build_array(jsonb_build_object('account','sales','debit',i.net_minor,'credit',0),
    jsonb_build_object('account','tax_payable','debit',i.tax_minor,'credit',0),jsonb_build_object('account','buyer_refund_payable','debit',0,'credit',i.gross_minor));
  END IF;
  IF coalesce(i.commission_minor,0)>0 THEN
   seller_entries:=seller_entries||public.finance_pair(CASE WHEN i.commission_settled THEN 'platform_refund_receivable' ELSE 'platform_payable' END,'commission_expense',i.commission_minor);
   platform_entries:=public.finance_pair('commission_revenue',CASE WHEN i.commission_settled THEN 'seller_refund_payable' ELSE 'seller_receivable' END,i.commission_minor);
  END IF;
  result:=public.finance_doc(i.id,i.seller_id,'credit_note',jsonb_build_object('case_id',c.id,'reason',_reason,'restock_confirmed',_restock,
   'prior_state',i.state,'amount_minor',i.gross_minor::text,'net_minor',i.net_minor::text,'tax_minor',i.tax_minor::text,'currency','YER'));
  PERFORM public.finance_post(result,'seller',i.seller_id,seller_entries);
  IF jsonb_array_length(platform_entries)>0 THEN PERFORM public.finance_post(result,'platform','00000000-0000-0000-0000-000000000000',platform_entries); END IF;
  UPDATE public.finance_invoices SET state=new_state WHERE id=i.id;
  FOR line IN SELECT r.id,r.offer_id,r.qty FROM public.finance_invoice_lines l JOIN public.purchase_requests r ON r.id=l.request_id WHERE l.invoice_id=i.id ORDER BY r.id FOR UPDATE OF r LOOP
   IF _restock THEN
    INSERT INTO public.finance_stock_returns(document_id,request_id,offer_id,qty) VALUES(result,line.id,line.offer_id,line.qty);
    UPDATE public.seller_offers SET stock_qty=stock_qty+line.qty WHERE id=line.offer_id;
   END IF;
   -- The legacy fulfilled state means prepared; its historic event is preserved.
   UPDATE public.purchase_requests SET status='cancelled',closed_at=now() WHERE id=line.id AND status='accepted';
  END LOOP;
  UPDATE public.finance_cases SET state='approved' WHERE id=c.id;
 END IF;
 RETURN public.finance_finish(_command_id,'case_decision',p,result);
END $$;

CREATE FUNCTION public.finance_refund_commission(_invoice_id uuid,_reference text,_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.finance_invoices; result uuid; p jsonb:=jsonb_build_object('invoice',_invoice_id,'reference',_reference); BEGIN
 IF NOT public.finance_admin() THEN RAISE EXCEPTION 'financial administration required'; END IF;
 result:=public.finance_begin(_command_id,'commission_refund',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO i FROM public.finance_invoices WHERE id=_invoice_id FOR UPDATE;
 IF NOT FOUND OR i.state<>'refund_pending' OR NOT i.commission_settled OR coalesce(i.commission_minor,0)=0 OR i.commission_returned THEN RAISE EXCEPTION 'commission refund not available'; END IF;
 result:=public.finance_doc(i.id,i.seller_id,'commission_refund',jsonb_build_object('amount_minor',i.commission_minor::text,'currency','YER','manual_payment_confirmed',true),public.finance_text(_reference,120));
 PERFORM public.finance_post(result,'seller',i.seller_id,public.finance_pair('cash','platform_refund_receivable',i.commission_minor));
 PERFORM public.finance_post(result,'platform','00000000-0000-0000-0000-000000000000',public.finance_pair('seller_refund_payable','cash',i.commission_minor));
 UPDATE public.finance_invoices SET commission_returned=true WHERE id=i.id;
 RETURN public.finance_finish(_command_id,'commission_refund',p,result);
END $$;

CREATE FUNCTION public.finance_refund_buyer(_invoice_id uuid,_reference text,_command_id uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i public.finance_invoices; result uuid; courier_pays boolean; p jsonb:=jsonb_build_object('invoice',_invoice_id,'reference',_reference); BEGIN
 result:=public.finance_begin(_command_id,'buyer_refund',p); IF result IS NOT NULL THEN RETURN result; END IF;
 SELECT * INTO i FROM public.finance_invoices WHERE id=_invoice_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'invoice not accessible'; END IF;
 courier_pays:=i.collector_kind='courier' AND NOT i.courier_remitted;
 IF NOT(public.finance_admin() OR (courier_pays AND public.finance_courier(i.collector_id)) OR (NOT courier_pays AND public.finance_seller(i.seller_id)))
 THEN RAISE EXCEPTION 'refund confirmation requires the cash custodian'; END IF;
 IF i.state<>'refund_pending' OR (i.commission_settled AND coalesce(i.commission_minor,0)>0 AND NOT i.commission_returned)
 THEN RAISE EXCEPTION 'refund requires an approved case and return of any settled commission'; END IF;
 result:=public.finance_doc(i.id,i.seller_id,'refund_voucher',jsonb_build_object('amount_minor',i.gross_minor::text,'currency','YER','paid_by',CASE WHEN courier_pays THEN 'courier' ELSE 'seller' END,'manual_payment_confirmed',true),public.finance_text(_reference,120));
 PERFORM public.finance_post(result,'seller',i.seller_id,public.finance_pair('buyer_refund_payable',CASE WHEN courier_pays THEN 'courier_receivable' ELSE 'cash' END,i.gross_minor));
 IF courier_pays THEN PERFORM public.finance_post(result,'courier',i.collector_id,public.finance_pair('merchant_payable','cash',i.gross_minor)); END IF;
 UPDATE public.finance_invoices SET state='refunded' WHERE id=i.id;
 RETURN public.finance_finish(_command_id,'buyer_refund',p,result);
END $$;

CREATE INDEX finance_buyer ON public.finance_invoices(buyer_id,created_at DESC);
CREATE INDEX finance_seller ON public.finance_invoices(seller_id,created_at DESC);
CREATE INDEX finance_courier ON public.finance_invoices(collector_id,created_at DESC) WHERE collector_id IS NOT NULL;
CREATE INDEX finance_docs_invoice ON public.finance_documents(invoice_id,created_at);

CREATE FUNCTION public.finance_visible(_invoice uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS(SELECT 1 FROM public.finance_invoices i WHERE i.id=_invoice AND
 (public.finance_admin() OR i.buyer_id=auth.uid() OR public.finance_seller(i.seller_id) OR public.finance_courier(i.collector_id)))
$$;
CREATE FUNCTION public.finance_document_visible(_doc uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.finance_documents d WHERE d.id=_doc AND public.finance_visible(d.invoice_id) AND
 (d.kind NOT IN ('commission_accrual','commission_settlement','commission_refund') OR public.finance_admin() OR public.finance_seller(d.seller_id)))
$$;
CREATE FUNCTION public.finance_get_document(_document_id uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; BEGIN
 IF NOT public.finance_document_visible(_document_id) THEN RAISE EXCEPTION 'financial document not accessible'; END IF;
 SELECT to_jsonb(d)||jsonb_build_object('invoice_no',(SELECT document_no FROM public.finance_documents WHERE invoice_id=d.invoice_id AND kind='invoice'),
  'invoice_snapshot',(SELECT payload FROM public.finance_documents WHERE invoice_id=d.invoice_id AND kind='invoice'))
 INTO result FROM public.finance_documents d WHERE d.id=_document_id;
 RETURN result;
END $$;

CREATE FUNCTION public.finance_workspace() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb; adm boolean; BEGIN
 IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication required'; END IF;
 adm:=public.finance_admin();
 SELECT jsonb_build_object('enabled',(SELECT enabled FROM public.finance_settings WHERE id),'is_admin',adm,
 'invoices',coalesce((SELECT jsonb_agg(x ORDER BY x.created_at DESC,x.id) FROM (
  SELECT i.id,i.seller_id,i.buyer_id,i.collector_id,i.collector_kind,i.state,i.created_at,i.gross_minor::text,i.net_minor::text,i.tax_minor::text,
   i.courier_remitted,i.commission_settled,i.commission_returned,
   (i.state='refund_pending' AND NOT(i.commission_settled AND coalesce(i.commission_minor,0)>0 AND NOT i.commission_returned)) AS refund_ready,
   CASE WHEN adm OR public.finance_seller(i.seller_id) THEN i.commission_minor::text ELSE NULL END AS commission_minor,
   i.issuer_snapshot->>'name' AS seller_name,i.buyer_snapshot->>'name' AS buyer_name,
   (i.buyer_id=auth.uid()) AS is_buyer,public.finance_seller(i.seller_id) AS is_seller,public.finance_courier(i.collector_id) AS is_courier,
   (SELECT document_no FROM public.finance_documents WHERE invoice_id=i.id AND kind='invoice') AS invoice_no,
   (SELECT id FROM public.finance_documents WHERE invoice_id=i.id AND kind='invoice') AS document_id,
   coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'reason',c.reason,'state',c.state,'created_at',c.created_at) ORDER BY c.created_at) FROM public.finance_cases c WHERE c.invoice_id=i.id),'[]'::jsonb) AS cases,
   coalesce((SELECT jsonb_agg(jsonb_build_object('id',d.id,'kind',d.kind,'document_no',d.document_no,'created_at',d.created_at) ORDER BY d.created_at,d.document_no)
    FROM public.finance_documents d WHERE d.invoice_id=i.id AND public.finance_document_visible(d.id)),'[]'::jsonb) AS documents
  FROM public.finance_invoices i WHERE public.finance_visible(i.id) ORDER BY i.created_at DESC,i.id LIMIT 100
 ) x),'[]'::jsonb),
 'terms',coalesce((SELECT jsonb_agg(t ORDER BY t.created_at DESC,t.id) FROM (
  SELECT t.*,s.name AS seller_name FROM public.finance_terms t JOIN public.sellers s ON s.id=t.seller_id
  WHERE adm OR public.finance_seller(t.seller_id) ORDER BY t.created_at DESC,t.id LIMIT 200
 ) t),'[]'::jsonb),
 'sellers',coalesce((SELECT jsonb_agg(s) FROM (SELECT id,name,city FROM public.sellers WHERE is_verified AND (adm OR public.finance_seller(id)) ORDER BY name,id LIMIT 500) s),'[]'::jsonb),
 'couriers',CASE WHEN adm OR EXISTS(SELECT 1 FROM public.sellers WHERE owner_id=auth.uid() AND is_verified) THEN
  coalesce((SELECT jsonb_agg(c) FROM (SELECT r.user_id AS id,coalesce(p.full_name,'مندوب') AS name FROM public.user_roles r LEFT JOIN public.profiles p ON p.id=r.user_id WHERE r.role='delivery' ORDER BY r.user_id LIMIT 500) c),'[]'::jsonb) ELSE '[]'::jsonb END,
 'eligible',coalesce((SELECT jsonb_agg(q) FROM (
  SELECT r.checkout_id,r.seller_id,r.buyer_id,s.name AS seller_name,r.address_snapshot,
   array_agg(r.id ORDER BY r.id) AS request_ids,bool_and(public.finance_consented(r.id)) AS purchase_confirmed,
   jsonb_agg(jsonb_build_object('id',r.id,'name',p.name_ar,'qty',r.qty,'price_yer',r.price_yer) ORDER BY r.id) AS items,
   round(sum(r.qty*r.price_yer)*100)::bigint::text AS gross_minor
  FROM public.purchase_requests r JOIN public.sellers s ON s.id=r.seller_id JOIN public.catalog_parts p ON p.id=r.part_id
  WHERE (adm OR public.finance_seller(r.seller_id)) AND r.status IN ('accepted','fulfilled') AND r.checkout_id IS NOT NULL AND r.address_snapshot IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM public.finance_invoice_lines l WHERE l.request_id=r.id)
  GROUP BY r.checkout_id,r.seller_id,r.buyer_id,s.name,r.address_snapshot ORDER BY r.checkout_id,r.seller_id LIMIT 100
 ) q),'[]'::jsonb),
 'purchase_confirmations',coalesce((SELECT jsonb_agg(q) FROM (
  SELECT r.checkout_id,r.seller_id,r.buyer_id,s.name AS seller_name,r.address_snapshot,
   array_agg(r.id ORDER BY r.id) AS request_ids,jsonb_agg(jsonb_build_object('id',r.id,'name',p.name_ar,'qty',r.qty,'price_yer',r.price_yer) ORDER BY r.id) AS items,
   round(sum(r.qty*r.price_yer)*100)::bigint::text AS gross_minor
  FROM public.purchase_requests r JOIN public.sellers s ON s.id=r.seller_id JOIN public.catalog_parts p ON p.id=r.part_id
  WHERE r.buyer_id=auth.uid() AND r.status IN ('accepted','fulfilled') AND r.checkout_id IS NOT NULL AND r.address_snapshot IS NOT NULL
  AND NOT public.finance_consented(r.id) AND NOT EXISTS(SELECT 1 FROM public.finance_invoice_lines l WHERE l.request_id=r.id)
  GROUP BY r.checkout_id,r.seller_id,r.buyer_id,s.name,r.address_snapshot ORDER BY r.checkout_id,r.seller_id LIMIT 100
 ) q),'[]'::jsonb),
 'balances',coalesce((SELECT jsonb_agg(b ORDER BY b.book,b.owner_id,b.account) FROM (
  SELECT j.book,j.owner_id,e.account,sum(e.debit_minor)::text AS debit_minor,sum(e.credit_minor)::text AS credit_minor,
   (sum(e.debit_minor)-sum(e.credit_minor))::text AS balance_minor
  FROM public.finance_journals j JOIN public.finance_entries e ON e.journal_id=j.id
  WHERE adm OR (j.book='seller' AND public.finance_seller(j.owner_id)) OR (j.book='courier' AND public.finance_courier(j.owner_id))
  GROUP BY j.book,j.owner_id,e.account
 ) b),'[]'::jsonb)
 ) INTO result;
 RETURN result;
END $$;

-- Deny every private helper explicitly, including inherited/default privileges.
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure AS signature,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'finance_%' LOOP
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated,service_role',f.signature);
  IF f.proname=ANY(ARRAY['finance_confirm_purchase','finance_propose_terms','finance_accept_terms','finance_issue_invoice','finance_record_collection','finance_confirm_delivery','finance_remit_courier',
   'finance_accrue_commission','finance_settle_commission','finance_request_case','finance_decide_case','finance_refund_commission','finance_refund_buyer','finance_get_document','finance_workspace'])
  THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',f.signature); END IF;
 END LOOP;
END $$;
