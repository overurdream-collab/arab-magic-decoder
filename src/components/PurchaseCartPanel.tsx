import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  cartTotal,
  putCartLine,
  removeCartLine,
  batchArguments,
  type CartLine,
} from "../lib/purchase-cart";
import {
  confirmationArguments,
  validateQuote,
  validateReceipt,
  type CheckoutQuote,
} from "@/lib/checkout";
import { supabase } from "@/integrations/supabase/client";
import { AuthBox, useSession } from "./AuthBox";
import { AddressBook } from "./AddressBook";
import { DeliveryAddress } from "./DeliveryAddress";
import { fmtYER } from "@/lib/catalog";

type Props = {
  lines: CartLine[];
  onChange: (lines: CartLine[]) => void;
  onSubmitted: (ids: string[]) => void;
  onBusyChange?: (busy: boolean) => void;
};

export function PurchaseCartPanel(props: Props) {
  const { session, ready } = useSession();
  return (
    <section
      dir="rtl"
      aria-label="سلة القطع"
      className="mt-8 space-y-4 rounded-2xl border bg-card p-5"
    >
      <h2 className="text-xl font-bold">سلة القطع</h2>
      {!ready ? (
        <p>جارٍ التحميل…</p>
      ) : session ? (
        <Checkout key={session.user.id} {...props} userId={session.user.id} />
      ) : (
        <AuthBox title="سجّل الدخول لإتمام طلب السلة" redirectPath="/orders" />
      )}
    </section>
  );
}

function Checkout({
  lines,
  onChange,
  onSubmitted,
  onBusyChange,
  userId,
}: Props & { userId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [addressId, setAddressId] = useState("");
  const [review, setReview] = useState<{
    lines: CartLine[];
    quote: CheckoutQuote;
    token: string;
  } | null>(null);
  const confirmed = review?.lines === lines && review.quote.address.id === addressId;
  const frozen = busy || uncertain;
  function selectAddress(id: string) {
    setAddressId(id);
    setReview(null);
    setError("");
  }
  async function reviewCart() {
    if (lock.current || !lines.length || !addressId || uncertain) return;
    lock.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    setReview(null);
    try {
      const { data, error } = await supabase.rpc("quote_purchase_checkout", {
        ...batchArguments(lines),
        _address_id: addressId,
      });
      if (error) throw error;
      setReview({
        lines,
        quote: validateQuote(data, lines, addressId),
        token: crypto.randomUUID(),
      });
    } catch {
      setError("تعذرت مراجعة السعر والتوفر. تحقق من العنوان والعروض ثم أعد المراجعة.");
    } finally {
      lock.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
  }
  async function submit() {
    if (lock.current || !review || !confirmed) return;
    lock.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    let ids: string[] | null = null;
    let indeterminate = false;
    try {
      const { data, error } = await supabase.rpc(
        "submit_purchase_checkout",
        confirmationArguments(review.quote, review.token),
      );
      if (error) {
        // PostgreSQL rejects the complete transaction; network failures may have committed.
        if (error.code && /^[0-9A-Z]{5}$/.test(error.code)) {
          setUncertain(false);
          setReview(null);
          setError(
            "لم يُرسل الطلب: قد تغير السعر أو العنوان أو التوفر، أو لديك طلب مفتوح للعرض نفسه. راجع طلباتك وأعد المراجعة.",
          );
          return;
        }
        throw error;
      }
      ids = validateReceipt(data, review.quote);
    } catch {
      setError(
        "تعذر التحقق من نتيجة الإرسال. يمكنك إعادة المحاولة بأمان بنفس التأكيد أو مراجعة طلباتك.",
      );
      setUncertain(true);
      indeterminate = true;
    } finally {
      lock.current = false;
      setBusy(false);
      onBusyChange?.(indeterminate);
    }
    if (ids) {
      setReview(null);
      setUncertain(false);
      onChange([]);
      onSubmitted(ids);
    }
  }
  return (
    <>
      {!lines.length && <p>السلة فارغة</p>}
      <fieldset disabled={frozen} className="space-y-3">
        {lines.map((line) => (
          <div
            key={line.offerId}
            className="flex flex-wrap items-center gap-3 rounded-lg border p-3"
          >
            <strong className="flex-1">{line.name}</strong>
            <label>
              الكمية{" "}
              <select
                value={line.quantity}
                onChange={(event) => {
                  setReview(null);
                  onChange(putCartLine(lines, { ...line, quantity: Number(event.target.value) }));
                }}
              >
                {Array.from({ length: Math.min(20, line.stock) }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <span>{fmtYER(line.price * line.quantity)}</span>
            <button
              type="button"
              onClick={() => {
                setReview(null);
                onChange(removeCartLine(lines, line.offerId));
              }}
            >
              حذف {line.name}
            </button>
          </div>
        ))}
      </fieldset>
      <p>الإجمالي التقديري: {fmtYER(cartTotal(lines))}</p>
      <AddressBook
        userId={userId}
        selectedId={addressId}
        onSelect={selectAddress}
        disabled={frozen}
      />
      {error && (
        <p role="alert" className="text-destructive">
          {error}{" "}
          <Link to="/orders" className="underline">
            عرض طلباتي
          </Link>
        </p>
      )}
      {confirmed && review ? (
        <div
          role="group"
          aria-label="تأكيد طلبات التوفر"
          className="space-y-3 rounded-xl border p-4"
        >
          <h3 className="font-bold">ملخص الطلب من الخادم</h3>
          {review.quote.lines.map((line) => (
            <p key={line.offerId}>
              {line.name} — {line.seller} · {line.quantity} × {fmtYER(line.price)} ={" "}
              {fmtYER(line.quantity * line.price)}
            </p>
          ))}
          <DeliveryAddress address={review.quote.address} />
          <p className="font-bold">إجمالي القطع: {fmtYER(review.quote.subtotal)}</p>
          <p className="text-sm text-muted-foreground">
            رسوم التوصيل لم تُحدد بعد ولا تدخل في إجمالي القطع. هذا طلب توفر؛ تُحجز الكمية عند
            موافقة التاجر، ولا يتم تحصيل أي مبلغ هنا.
          </p>
          <div className="flex gap-3">
            <button type="button" disabled={frozen} onClick={() => setReview(null)}>
              رجوع للتعديل
            </button>
            <button
              type="button"
              className="rounded-lg bg-primary px-4 py-2 font-bold text-primary-foreground disabled:opacity-50"
              disabled={busy}
              onClick={() => void submit()}
            >
              {busy
                ? "جارٍ الإرسال"
                : uncertain
                  ? "إعادة محاولة التأكيد بأمان"
                  : "تأكيد إرسال طلبات التوفر"}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="rounded-lg bg-primary px-4 py-2 font-bold text-primary-foreground disabled:opacity-50"
          disabled={frozen || !lines.length || !addressId}
          onClick={() => void reviewCart()}
        >
          {busy ? "جارٍ مراجعة السعر والتوفر…" : "مراجعة الطلب قبل الإرسال"}
        </button>
      )}
    </>
  );
}
