import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useSession } from "@/components/AuthBox";
import { FINANCE_DOCUMENTS, formatMinor } from "@/lib/finance";

export const Route = createFileRoute("/finance/$documentId")({ component: FinancialDocument });
type InvoiceSnapshot = {
  issuer: {
    name: string;
    address: string;
    registration: string;
    tax_id: string;
    tax_statement: string;
  };
  buyer: { name: string };
  address: { recipient: string; phone: string; city: string; street: string };
  items: Array<{
    request_id: string;
    name_ar: string;
    oem_number: string;
    qty: number;
    unit_minor: string | number;
  }>;
  gross_minor: string;
  net_minor: string;
  tax_minor: string;
  tax_rate_bps: number;
};
type Document = {
  id: string;
  kind: string;
  invoice_id: string;
  document_no: string;
  invoice_no: string;
  external_ref: string | null;
  created_at: string;
  invoice_snapshot: InvoiceSnapshot;
  payload: {
    amount_minor?: string;
    reason?: string;
    proof?: string;
    commission_bps?: number;
    agreement_ref?: string;
    restock_confirmed?: boolean;
    recorded_by_name?: string;
  };
};
function FinancialDocument() {
  const { documentId } = Route.useParams();
  const { session } = useSession();
  const query = useQuery({
    queryKey: ["financial-document", session?.user.id, documentId],
    enabled: !!session,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("finance_get_document", {
        _document_id: documentId,
      });
      if (error) throw error;
      return data as unknown as Document;
    },
  });
  if (query.isLoading) return <p>جارٍ تحميل المستند…</p>;
  if (query.isError || !query.data)
    return (
      <div role="alert">
        <p>تعذر عرض المستند أو لا تملك صلاحية الاطلاع عليه.</p>
        <button className="mt-3 rounded-lg border px-3 py-2" onClick={() => query.refetch()}>
          إعادة المحاولة
        </button>
      </div>
    );
  const d = query.data;
  const snapshot = d.invoice_snapshot;
  return (
    <>
      <div className="flex gap-3 print:hidden">
        <Link className="rounded-lg border px-3 py-2" to="/finance">
          العودة إلى السجل
        </Link>
        <button className="rounded-lg border px-3 py-2" onClick={() => window.print()}>
          طباعة / حفظ PDF
        </button>
      </div>
      <article
        className="finance-print space-y-5 rounded-xl border bg-card p-6 text-card-foreground"
        dir="rtl"
      >
        <header className="flex flex-wrap justify-between gap-4">
          <div>
            <h2 className="text-2xl font-black">{FINANCE_DOCUMENTS[d.kind]}</h2>
            <p dir="ltr">{d.document_no}</p>
          </div>
          <div>
            <p>التاريخ: {new Date(d.created_at).toLocaleString("ar-YE")}</p>
            <p>مرجع الفاتورة: {d.invoice_no}</p>
          </div>
        </header>
        <div className="grid gap-4 sm:grid-cols-2">
          <section>
            <h3 className="font-bold">التاجر مصدر الفاتورة</h3>
            <p>{snapshot.issuer.name}</p>
            <p>{snapshot.issuer.address}</p>
            <p>السجل: {snapshot.issuer.registration}</p>
            {snapshot.issuer.tax_id && <p>الرقم الضريبي: {snapshot.issuer.tax_id}</p>}
          </section>
          <section>
            <h3 className="font-bold">العميل</h3>
            <p>{snapshot.buyer.name}</p>
            <p>المستلم: {snapshot.address.recipient}</p>
            <p>
              {snapshot.address.city}، {snapshot.address.street}
            </p>
            <p>{snapshot.address.phone}</p>
          </section>
        </div>
        {d.kind === "invoice" ? (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead>
                  <tr className="border-b">
                    <th className="p-2">القطعة / OEM</th>
                    <th>الكمية</th>
                    <th>سعر الوحدة شامل الضريبة</th>
                    <th>الإجمالي</th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.items.map((line) => (
                    <tr key={line.request_id} className="border-b">
                      <td className="p-2">
                        {line.name_ar}
                        <br />
                        <span dir="ltr">{line.oem_number}</span>
                      </td>
                      <td>{line.qty}</td>
                      <td>{formatMinor(line.unit_minor)}</td>
                      <td>
                        {formatMinor((BigInt(line.unit_minor) * BigInt(line.qty)).toString())}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-2">
              <p>الصافي قبل الضريبة: {formatMinor(snapshot.net_minor)}</p>
              <p>
                الضريبة ({snapshot.tax_rate_bps / 100}٪): {formatMinor(snapshot.tax_minor)}
              </p>
              <p className="text-lg font-bold">
                إجمالي الفاتورة: {formatMinor(snapshot.gross_minor)}
              </p>
              <p className="text-sm">{snapshot.issuer.tax_statement}</p>
            </div>
          </>
        ) : (
          <section className="space-y-3 rounded-lg border p-4">
            {d.payload.amount_minor !== undefined && (
              <p className="text-xl font-bold">
                مبلغ المستند: {formatMinor(d.payload.amount_minor)}
              </p>
            )}
            {d.external_ref && <p>مرجع القبض / الصرف: {d.external_ref}</p>}
            {d.payload.reason && <p>السبب: {d.payload.reason}</p>}
            {d.payload.proof && <p>إقرار / إثبات الاستلام: {d.payload.proof}</p>}
            {d.payload.agreement_ref && (
              <p>
                اتفاق العمولة: {d.payload.agreement_ref} — {Number(d.payload.commission_bps) / 100}٪
              </p>
            )}
            {d.payload.restock_confirmed !== undefined && (
              <p>
                {d.payload.restock_confirmed
                  ? "أُقرت إعادة القطع للمخزون"
                  : "لم تُعد القطع للمخزون"}
              </p>
            )}
          </section>
        )}
        <footer className="border-t pt-3 text-sm">
          <p>سجل المستند: {d.payload.recorded_by_name ?? "مستخدم مخول"}</p>
          <p>
            عملة المستند: الريال اليمني. ترتبط التصحيحات والإلغاءات بمستندات مستقلة في سجل الفاتورة.
          </p>
        </footer>
      </article>
      <style>{`@media print {body * {visibility:hidden;} .finance-print,.finance-print * {visibility:visible;} .finance-print {position:absolute;inset:0;border:0;border-radius:0;color:#000;background:#fff;} .finance-print tr {break-inside:avoid;} .finance-print thead {display:table-header-group;}}`}</style>
    </>
  );
}
