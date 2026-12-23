import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { DeliveryAddress } from "@/components/DeliveryAddress";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Json } from "@/integrations/supabase/types";
import {
  FINANCE_ACCOUNTS,
  FINANCE_DOCUMENTS,
  FINANCE_STATES,
  formatMinor,
  percentToBps,
  type FinanceEligible,
  type FinanceInvoice,
  type FinanceTerm,
  type FinanceWorkspace,
} from "@/lib/finance";

const button = "rounded-lg border px-3 py-2 text-sm font-bold disabled:opacity-50";
const input = "mt-1 w-full rounded-lg border bg-background px-3 py-2";
type Action = {
  kind:
    | "invoice"
    | "purchase"
    | "terms"
    | "accept"
    | "collect"
    | "delivery"
    | "remit"
    | "accrue"
    | "settle"
    | "case"
    | "approve"
    | "reject"
    | "refund_commission"
    | "refund";
  invoice?: FinanceInvoice;
  eligible?: FinanceEligible;
  term?: FinanceTerm;
  caseId?: string;
};
const ACTIONS: Record<Action["kind"], string> = {
  purchase: "تأكيد الشراء",
  invoice: "إصدار فاتورة التاجر",
  terms: "اقتراح اتفاق عمولة",
  accept: "قبول اتفاق العمولة",
  collect: "تأكيد تحصيل المبلغ",
  delivery: "تأكيد استلام العميل",
  remit: "تأكيد استلام عهدة المندوب",
  accrue: "إثبات استحقاق العمولة",
  settle: "تأكيد استلام عمولة المنصة",
  case: "طلب إلغاء أو مرتجع",
  approve: "اعتماد الإلغاء أو المرتجع",
  reject: "رفض الإلغاء أو المرتجع",
  refund_commission: "تأكيد رد العمولة للتاجر",
  refund: "تأكيد رد المبلغ للعميل",
};

export function FinancePanel({ userId }: { userId: string }) {
  const [action, setAction] = useState<Action | null>(null);
  const [lastDocument, setLastDocument] = useState("");
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["finance", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("finance_workspace");
      if (error) throw error;
      return data as unknown as FinanceWorkspace;
    },
  });
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["finance", userId] });
    await qc.invalidateQueries({ queryKey: ["my-requests"] });
    await qc.invalidateQueries({ queryKey: ["seller-requests"] });
  };
  if (query.isLoading) return <p>جارٍ تحميل المستندات والأرصدة…</p>;
  if (query.isError || !query.data)
    return (
      <div role="alert" className="space-y-3 rounded-xl border p-5">
        <p>تعذر تحميل الدورة المالية. تحقق من الاتصال وتطبيق ترحيل الوحدة على البيئة المعتمدة.</p>
        <button className={button} onClick={() => query.refetch()}>
          إعادة المحاولة
        </button>
      </div>
    );
  const data = query.data;
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <p>الفواتير والتحصيل والعهد والعمولات والإلغاءات والمرتجعات.</p>
        <button className={button} onClick={refresh}>
          تحديث السجل
        </button>
      </div>
      {!data.enabled && (
        <p role="status" className="rounded-xl border p-4">
          الكتابة المالية غير مفعلة في هذه البيئة. المستندات السابقة متاحة للقراءة.
        </p>
      )}
      <p className="rounded-xl bg-muted p-4 text-sm">
        التاجر مصدر فاتورة القطع. يستلم المبلغ التاجر أو المندوب المحدد في الفاتورة. تأكيد القبض أو
        الصرف هنا يسجل حركة حدثت فعلياً؛ لا ينفذ تحويل أموال أو دفعاً إلكترونياً.
      </p>
      {lastDocument && (
        <p role="status">
          تم تسجيل الحركة.{" "}
          <Link
            className="underline"
            to="/finance/$documentId"
            params={{ documentId: lastDocument }}
          >
            عرض المستند المسجل
          </Link>
        </p>
      )}
      {data.sellers.length > 0 && (
        <section className="space-y-3 rounded-xl border p-4">
          <div className="flex flex-wrap justify-between gap-3">
            <h2 className="text-xl font-bold">اتفاقات العمولة</h2>
            {data.is_admin && (
              <button
                className={button}
                disabled={!data.enabled}
                onClick={() => setAction({ kind: "terms" })}
              >
                اقتراح اتفاق عمولة
              </button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            النسبة تحتاج اتفاقاً صريحاً يقبله التاجر. تُحتسب على قيمة القطع قبل الضريبة بعد إثبات
            الاستلام، وتُثبت على الطلب مرة واحدة.
          </p>
          {data.terms.length === 0 && <p>لم تعتمد عمولات بعد.</p>}
          {data.terms.map((term) => (
            <div
              key={term.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted p-3"
            >
              <span>
                {term.seller_name} · {term.commission_bps / 100}٪ · {term.agreement_ref} ·{" "}
                {term.accepted_at ? "قبله التاجر" : "بانتظار قبول التاجر"}
              </span>
              {!term.accepted_at && !data.is_admin && (
                <button
                  className={button}
                  disabled={!data.enabled}
                  onClick={() => setAction({ kind: "accept", term })}
                >
                  قبول اتفاق العمولة
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {data.purchase_confirmations.length > 0 && (
        <section className="space-y-3 rounded-xl border p-4">
          <h2 className="text-xl font-bold">طلبات بانتظار تأكيد الشراء</h2>
          <p>بعد تأكيد التوفر من التاجر، راجع القطع والعنوان واعتمد الشراء قبل إصدار الفاتورة.</p>
          {data.purchase_confirmations.map((group) => (
            <article
              key={`${group.checkout_id}-${group.seller_id}`}
              className="space-y-3 rounded-lg bg-muted p-4"
            >
              <p className="font-bold">
                {group.seller_name} · {formatMinor(group.gross_minor)}
              </p>
              <ul>
                {group.items.map((item) => (
                  <li key={item.id}>
                    {item.name} × {item.qty}
                  </li>
                ))}
              </ul>
              <DeliveryAddress address={group.address_snapshot ?? null} />
              <button
                className={button}
                disabled={!data.enabled}
                onClick={() => setAction({ kind: "purchase", eligible: group })}
              >
                تأكيد الشراء
              </button>
            </article>
          ))}
        </section>
      )}
      {data.eligible.length > 0 && (
        <section className="space-y-3 rounded-xl border p-4">
          <h2 className="text-xl font-bold">طلبات مقبولة جاهزة للفوترة</h2>
          {data.eligible.map((group) => (
            <article
              key={`${group.checkout_id}-${group.seller_id}`}
              className="space-y-2 rounded-lg bg-muted p-3"
            >
              <p className="font-bold">
                {group.seller_name} — {formatMinor(group.gross_minor)}
              </p>
              <ul>
                {group.items.map((item) => (
                  <li key={item.id}>
                    {item.name} × {item.qty}
                  </li>
                ))}
              </ul>
              <button
                className={button}
                disabled={!data.enabled || !group.purchase_confirmed}
                onClick={() => setAction({ kind: "invoice", eligible: group })}
              >
                إصدار فاتورة التاجر
              </button>
              {!group.purchase_confirmed && (
                <p className="text-sm">بانتظار تأكيد الشراء من العميل.</p>
              )}
            </article>
          ))}
        </section>
      )}
      <section className="space-y-3">
        <h2 className="text-xl font-bold">سجل الفواتير — أحدث 100 فاتورة متاحة لحسابك</h2>
        {data.invoices.length === 0 && (
          <p className="rounded-xl border p-5">لا توجد فواتير متاحة لهذا الحساب.</p>
        )}
        {data.invoices.map((invoice) => (
          <InvoiceCard key={invoice.id} invoice={invoice} data={data} open={setAction} />
        ))}
      </section>
      {data.balances.length > 0 && <Balances data={data} />}
      {action && (
        <FinanceAction
          key={`${action.kind}-${action.invoice?.id ?? action.term?.id ?? action.eligible?.checkout_id}`}
          action={action}
          data={data}
          close={() => setAction(null)}
          done={async (documentId) => {
            setAction(null);
            if (documentId) setLastDocument(documentId);
            await refresh();
          }}
          review={async () => {
            setAction(null);
            await refresh();
          }}
        />
      )}
    </div>
  );
}

function InvoiceCard({
  invoice: i,
  data,
  open,
}: {
  invoice: FinanceInvoice;
  data: FinanceWorkspace;
  open: (action: Action) => void;
}) {
  const adminOrSeller = data.is_admin || i.is_seller;
  const pendingCase = i.cases.find((c) => c.state === "requested");
  const canCollect = data.is_admin || (i.collector_kind === "seller" ? i.is_seller : i.is_courier);
  const courierPaysRefund = i.collector_kind === "courier" && !i.courier_remitted;
  const canRefund = data.is_admin || (courierPaysRefund ? i.is_courier : i.is_seller);
  const acceptedTerms = data.terms.filter((t) => t.seller_id === i.seller_id && t.accepted_at);
  const act = (kind: Action["kind"], show: boolean, caseId?: string) =>
    show && (
      <button
        className={button}
        disabled={!data.enabled}
        onClick={() => open({ kind, invoice: i, ...(caseId ? { caseId } : {}) })}
      >
        {ACTIONS[kind]}
      </button>
    );
  return (
    <article className="space-y-3 rounded-xl border p-5" aria-label={`الفاتورة ${i.invoice_no}`}>
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="font-bold">
          <Link
            className="underline"
            to="/finance/$documentId"
            params={{ documentId: i.document_id }}
          >
            {i.invoice_no}
          </Link>
        </h3>
        <span>{FINANCE_STATES[i.state]}</span>
      </div>
      <p>
        {i.seller_name} · العميل: {i.buyer_name}
      </p>
      <p>
        الإجمالي المتفق عليه: <b>{formatMinor(i.gross_minor)}</b> · الضريبة المستخرجة منه:{" "}
        {formatMinor(i.tax_minor)}
      </p>
      <p>
        التحصيل لدى: {i.collector_kind === "seller" ? "التاجر" : "المندوب المعين"}
        {i.collector_kind === "courier" &&
          ` · ${i.courier_remitted ? "أكد التاجر استلام العهدة" : "العهدة لم تسلم للتاجر بعد"}`}
      </p>
      {adminOrSeller && (
        <p>
          عمولة الطلب:{" "}
          {i.commission_minor === null
            ? "لم تحدد باتفاق بعد"
            : `${formatMinor(i.commission_minor)} · ${i.commission_settled ? "سويت مع المنصة" : "لم تحصلها المنصة بعد"}`}
        </p>
      )}
      {pendingCase && (
        <p role="status" className="rounded-lg bg-muted p-3">
          طلب إلغاء/مرتجع قيد المراجعة: {pendingCase.reason}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {act("collect", i.state === "issued" && canCollect && !pendingCase)}
        {act("delivery", i.state === "paid" && (data.is_admin || i.is_buyer) && !pendingCase)}
        {act(
          "remit",
          ["paid", "delivered"].includes(i.state) &&
            i.collector_kind === "courier" &&
            !i.courier_remitted &&
            adminOrSeller &&
            !pendingCase,
        )}
        {act(
          "accrue",
          i.state === "delivered" &&
            i.commission_minor === null &&
            acceptedTerms.length > 0 &&
            adminOrSeller &&
            !pendingCase,
        )}
        {act(
          "settle",
          i.state === "delivered" &&
            i.commission_minor !== null &&
            BigInt(i.commission_minor) > 0n &&
            !i.commission_settled &&
            data.is_admin &&
            (i.collector_kind === "seller" || i.courier_remitted) &&
            !pendingCase,
        )}
        {act(
          "case",
          ["issued", "paid", "delivered"].includes(i.state) &&
            !pendingCase &&
            (data.is_admin || i.is_buyer || i.is_seller),
        )}
        {act("approve", !!pendingCase && data.is_admin, pendingCase?.id)}
        {act("reject", !!pendingCase && data.is_admin, pendingCase?.id)}
        {act(
          "refund_commission",
          i.state === "refund_pending" &&
            i.commission_settled &&
            BigInt(i.commission_minor ?? "0") > 0n &&
            !i.commission_returned &&
            data.is_admin,
        )}
        {act(
          "refund",
          i.state === "refund_pending" &&
            canRefund &&
            (!i.commission_settled ||
              BigInt(i.commission_minor ?? "0") === 0n ||
              i.commission_returned),
        )}
      </div>
      {i.documents.length > 0 && (
        <details>
          <summary className="cursor-pointer font-bold">
            المستندات المرتبطة ({i.documents.length})
          </summary>
          <ul className="mt-2 space-y-2">
            {i.documents.map((d) => (
              <li key={d.id}>
                <Link className="underline" to="/finance/$documentId" params={{ documentId: d.id }}>
                  {FINANCE_DOCUMENTS[d.kind]} — {d.document_no}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  );
}

function Balances({ data }: { data: FinanceWorkspace }) {
  const [book, setBook] = useState(
    data.is_admin && data.balances.some((balance) => balance.book === "platform")
      ? "platform"
      : (data.balances[0]?.book ?? "seller"),
  );
  const labels: Record<string, string> = {
    platform: "دفتر المنصة",
    seller: "دفتر التاجر",
    courier: "دفتر عهد المندوب",
  };
  return (
    <section className="space-y-3 rounded-xl border p-4">
      <h2 className="text-xl font-bold">كشف الأرصدة من القيود المسجلة</h2>
      <label>
        الدفتر
        <select
          aria-label="الدفتر"
          className={input}
          value={book}
          onChange={(e) => setBook(e.target.value)}
        >
          {Array.from(new Set(data.balances.map((b) => b.book))).map((b) => (
            <option key={b} value={b}>
              {labels[b]}
            </option>
          ))}
        </select>
      </label>
      <p className="text-sm text-muted-foreground">
        المدين والدائن مفصولان لكل صاحب دفتر. إيراد المنصة هو العمولة المسجلة؛ مبالغ القطع تبقى في
        دفاتر التجار وعهد المندوبين.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-right text-sm">
          <thead>
            <tr>
              <th>الحساب</th>
              <th>صاحب الدفتر</th>
              <th>مدين</th>
              <th>دائن</th>
              <th>الرصيد المدين / (الدائن)</th>
            </tr>
          </thead>
          <tbody>
            {data.balances
              .filter((b) => b.book === book)
              .map((b) => (
                <tr key={`${b.owner_id}-${b.account}`} className="border-t">
                  <td className="p-2">{FINANCE_ACCOUNTS[b.account]}</td>
                  <td>
                    {book === "platform"
                      ? "قِطَع"
                      : (data.sellers.find((s) => s.id === b.owner_id)?.name ??
                        data.couriers.find((c) => c.id === b.owner_id)?.name ??
                        b.owner_id.slice(0, 8))}
                  </td>
                  <td>{formatMinor(b.debit_minor)}</td>
                  <td>{formatMinor(b.credit_minor)}</td>
                  <td>{formatMinor(b.balance_minor)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type PreparedCommand = {
  run: () => PromiseLike<{ data: string | null; error: { code?: string; message: string } | null }>;
  document: boolean;
};
function FinanceAction({
  action: a,
  data,
  close,
  done,
  review,
}: {
  action: Action;
  data: FinanceWorkspace;
  close: () => void;
  done: (id?: string) => Promise<void>;
  review: () => Promise<void>;
}) {
  const [values, setValues] = useState({
    name: a.eligible?.seller_name ?? "",
    address: "",
    registration: "",
    tax_id: "",
    tax_statement: "",
    tax_percent: "",
    collector_kind: "seller",
    collector_id: "",
    seller_id: "",
    commission_percent: "",
    agreement_ref: "",
    reference: "",
    reason: "",
    terms_id: "",
  });
  const [confirmed, setConfirmed] = useState(false);
  const [restock, setRestock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [frozen, setFrozen] = useState(false);
  const pending = useRef<PreparedCommand | null>(null);
  const set =
    (key: keyof typeof values) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setValues((v) => ({ ...v, [key]: e.target.value }));
  function prepare(): PreparedCommand {
    const id = crypto.randomUUID();
    const i = a.invoice;
    const ref = values.reference.trim();
    const taxBps = a.kind === "invoice" ? percentToBps(values.tax_percent) : 0;
    const commissionBps = a.kind === "terms" ? percentToBps(values.commission_percent) : 0;
    if (a.kind === "terms" && commissionBps < 500)
      throw new Error("نسبة العمولة المقترحة تبدأ من 5٪ وفق السياسة الحالية.");
    switch (a.kind) {
      case "purchase":
        return {
          document: false,
          run: () =>
            supabase.rpc("finance_confirm_purchase", {
              _request_ids: a.eligible!.request_ids,
              _command_id: id,
            }),
        };
      case "invoice":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_issue_invoice", {
              _request_ids: a.eligible!.request_ids,
              _issuer: {
                name: values.name,
                address: values.address,
                registration: values.registration,
                tax_id: values.tax_id,
                tax_statement: values.tax_statement,
              } as Json,
              _tax_rate_bps: taxBps,
              _collector_kind: values.collector_kind,
              _collector_id: values.collector_kind === "courier" ? values.collector_id : null,
              _command_id: id,
            }),
        };
      case "terms":
        return {
          document: false,
          run: () =>
            supabase.rpc("finance_propose_terms", {
              _seller_id: values.seller_id,
              _commission_bps: commissionBps,
              _agreement_ref: values.agreement_ref,
              _command_id: id,
            }),
        };
      case "accept":
        return {
          document: false,
          run: () =>
            supabase.rpc("finance_accept_terms", { _terms_id: a.term!.id, _command_id: id }),
        };
      case "collect":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_record_collection", {
              _invoice_id: i!.id,
              _amount_minor: Number(i!.gross_minor),
              _reference: ref,
              _command_id: id,
            }),
        };
      case "delivery":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_confirm_delivery", {
              _invoice_id: i!.id,
              _proof: values.reason,
              _command_id: id,
            }),
        };
      case "remit":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_remit_courier", {
              _invoice_id: i!.id,
              _reference: ref,
              _command_id: id,
            }),
        };
      case "accrue":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_accrue_commission", {
              _invoice_id: i!.id,
              _terms_id: values.terms_id,
              _command_id: id,
            }),
        };
      case "settle":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_settle_commission", {
              _invoice_id: i!.id,
              _reference: ref,
              _command_id: id,
            }),
        };
      case "case":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_request_case", {
              _invoice_id: i!.id,
              _reason: values.reason,
              _command_id: id,
            }),
        };
      case "approve":
      case "reject":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_decide_case", {
              _case_id: a.caseId!,
              _approve: a.kind === "approve",
              _restock: a.kind === "approve" && restock,
              _reason: values.reason,
              _command_id: id,
            }),
        };
      case "refund_commission":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_refund_commission", {
              _invoice_id: i!.id,
              _reference: ref,
              _command_id: id,
            }),
        };
      case "refund":
        return {
          document: true,
          run: () =>
            supabase.rpc("finance_refund_buyer", {
              _invoice_id: i!.id,
              _reference: ref,
              _command_id: id,
            }),
        };
    }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!confirmed || busy) return;
    setBusy(true);
    setError("");
    try {
      pending.current ??= prepare();
      setFrozen(true);
      const result = await pending.current.run();
      if (result.error) {
        if (["P0001", "23505", "23514", "42501", "22P02"].includes(result.error.code ?? "")) {
          pending.current = null;
          setFrozen(false);
          throw new Error(
            result.error.code === "23505"
              ? "المستند أو مرجع الحركة مسجل سابقاً. راجع السجل قبل أي إعادة تسجيل."
              : "رفض الخادم الحركة. راجع الصلاحية وحالة الطلب والاتفاق والمبلغ ثم حدّث السجل.",
          );
        }
        throw new Error(
          "تعذر التأكد من نتيجة التسجيل. أعد المحاولة بنفس البيانات، أو راجع السجل؛ لن ننشئ طلباً جديداً عند إعادة المحاولة.",
        );
      }
      await done(pending.current.document ? (result.data ?? undefined) : undefined);
    } catch (e) {
      setError(e instanceof Error ? e.message : "تعذر تسجيل الحركة.");
    } finally {
      setBusy(false);
    }
  }
  const field = (key: keyof typeof values, label: string, maxLength = 200, required = true) => (
    <label className="block text-sm">
      {label}
      <input
        className={input}
        value={values[key]}
        onChange={set(key)}
        required={required}
        minLength={required ? 3 : undefined}
        maxLength={maxLength}
        disabled={frozen || busy}
      />
    </label>
  );
  const referenceNeeded = ["collect", "remit", "settle", "refund_commission", "refund"].includes(
    a.kind,
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (frozen) void review();
          else close();
        }
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[90vh] overflow-y-auto"
        dir="rtl"
      >
        <DialogHeader>
          <DialogTitle>{ACTIONS[a.kind]}</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={submit}>
          {a.invoice && (
            <p>
              {a.invoice.invoice_no} · {a.invoice.seller_name} · إجمالي الفاتورة{" "}
              {formatMinor(a.invoice.gross_minor)}
            </p>
          )}
          {a.kind === "purchase" && (
            <div className="space-y-3">
              <p>
                أوافق على شراء البنود التالية من {a.eligible!.seller_name} بإجمالي{" "}
                {formatMinor(a.eligible!.gross_minor)} وتسليمها إلى العنوان المعروض. يصدر التاجر
                الفاتورة دون زيادة على السعر الإجمالي المتفق عليه.
              </p>
              <ul>
                {a.eligible!.items.map((item) => (
                  <li key={item.id}>
                    {item.name} × {item.qty}
                  </li>
                ))}
              </ul>
              <DeliveryAddress address={a.eligible!.address_snapshot ?? null} />
            </div>
          )}
          {a.kind === "invoice" && (
            <>
              <p className="text-sm">
                السعر الإجمالي هو المتفق عليه في الطلب؛ تُستخرج الضريبة منه. أدخل بيانات التاجر
                القانونية ونسبة الضريبة المعتمدة له. العمولة تضبط باتفاق منفصل.
              </p>
              {field("name", "اسم التاجر مصدر الفاتورة", 120)}
              {field("address", "عنوان مصدر الفاتورة", 300)}
              {field("registration", "رقم سجل التاجر", 100)}
              {field("tax_id", "الرقم الضريبي للتاجر", 100, false)}
              {field("tax_statement", "بيان المعاملة الضريبية المعتمد", 300)}
              <label className="block">
                نسبة الضريبة داخل السعر %
                <input
                  className={input}
                  value={values.tax_percent}
                  onChange={set("tax_percent")}
                  inputMode="decimal"
                  required
                  disabled={frozen || busy}
                />
              </label>
              <label className="block">
                جهة التحصيل
                <select
                  aria-label="جهة التحصيل"
                  className={input}
                  value={values.collector_kind}
                  onChange={set("collector_kind")}
                  disabled={frozen || busy}
                >
                  <option value="seller">التاجر</option>
                  <option value="courier">مندوب التوصيل</option>
                </select>
              </label>
              {values.collector_kind === "courier" && (
                <label className="block">
                  المندوب المسؤول عن العهدة
                  <select
                    aria-label="المندوب المسؤول عن العهدة"
                    className={input}
                    value={values.collector_id}
                    onChange={set("collector_id")}
                    required
                    disabled={frozen || busy}
                  >
                    <option value="">اختر المندوب</option>
                    {data.couriers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
          {a.kind === "terms" && (
            <>
              <label className="block">
                التاجر
                <select
                  aria-label="التاجر"
                  className={input}
                  value={values.seller_id}
                  onChange={set("seller_id")}
                  required
                  disabled={frozen || busy}
                >
                  <option value="">اختر التاجر</option>
                  {data.sellers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                نسبة العمولة المقترحة %
                <input
                  className={input}
                  value={values.commission_percent}
                  onChange={set("commission_percent")}
                  inputMode="decimal"
                  required
                  disabled={frozen || busy}
                />
              </label>
              {field("agreement_ref", "مرجع اتفاق العمولة", 200)}
            </>
          )}
          {a.kind === "accept" && (
            <p>
              أقبل اتفاق {a.term!.agreement_ref} بنسبة {a.term!.commission_bps / 100}٪ من قيمة القطع
              قبل الضريبة بعد إثبات استلام العميل. يُسجل قبولي باسمي وتاريخه.
            </p>
          )}
          {a.kind === "accrue" && (
            <label className="block">
              اتفاق العمولة المقبول
              <select
                aria-label="اتفاق العمولة المقبول"
                className={input}
                value={values.terms_id}
                onChange={set("terms_id")}
                required
                disabled={frozen || busy}
              >
                <option value="">اختر أحدث اتفاق مقبول</option>
                {data.terms
                  .filter((t) => t.seller_id === a.invoice!.seller_id && t.accepted_at)
                  .sort(
                    (x, y) =>
                      y.accepted_at!.localeCompare(x.accepted_at!) || y.id.localeCompare(x.id),
                  )
                  .slice(0, 1)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.agreement_ref} — {t.commission_bps / 100}٪
                    </option>
                  ))}
              </select>
            </label>
          )}
          {referenceNeeded && (
            <>
              {field("reference", "مرجع القبض أو الصرف الفعلي", 120)}
              <p className="text-sm">
                يجب أن تكون الحركة قد تمت فعلياً. المرجع فريد لمنع تسجيل التحويل نفسه مرتين. لا تدخل
                أرقام البطاقات أو كلمات المرور.
              </p>
              {["settle", "refund_commission"].includes(a.kind) && (
                <p className="font-bold">
                  مبلغ العمولة: {formatMinor(a.invoice!.commission_minor ?? "0")}
                </p>
              )}
            </>
          )}
          {["case", "approve", "reject", "delivery"].includes(a.kind) &&
            field(
              "reason",
              a.kind === "delivery" ? "إثبات أو إقرار استلام القطع" : "السبب والتفاصيل",
              500,
            )}
          {["case", "approve"].includes(a.kind) && (
            <p className="rounded-lg bg-muted p-3 text-sm">
              هذا الإجراء يشمل كامل الفاتورة وجميع بنودها. المرتجعات والتحصيلات الجزئية ليست ضمن هذه
              المرحلة.
            </p>
          )}
          {a.kind === "approve" && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={restock}
                onChange={(e) => setRestock(e.target.checked)}
                disabled={frozen || busy}
              />
              استلم التاجر جميع القطع فعلياً بحالة تسمح بإعادتها للمخزون. دون هذا الإقرار لا تزداد
              الكميات.
            </label>
          )}
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              required
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              disabled={frozen || busy}
            />
            أؤكد صحة البيانات ووقوع الحدث المذكور أو موافقتي عليه، وأوافق على تسجيله باسمي.
          </label>
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="flex gap-2">
            <button className={button} disabled={busy || !confirmed || !data.enabled} type="submit">
              {busy ? "جارٍ التسجيل…" : frozen ? "إعادة نفس الطلب" : "تسجيل الحركة"}
            </button>
            <button
              type="button"
              className={button}
              disabled={busy}
              onClick={frozen ? review : close}
            >
              {frozen ? "مراجعة السجل" : "إغلاق"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
