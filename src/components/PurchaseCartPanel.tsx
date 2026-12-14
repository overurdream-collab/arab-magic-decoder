import { useRef, useState } from "react";
import { cartTotal, putCartLine, removeCartLine, type CartLine } from "../lib/purchase-cart";
import { submitPurchaseCart } from "../lib/purchase-cart-submit";

type Props = {
  lines: CartLine[];
  onChange: (lines: CartLine[]) => void;
  rpc: Parameters<typeof submitPurchaseCart>[1];
  onSubmitted: (ids: string[]) => void;
  onBusyChange?: (busy: boolean) => void;
};

export function PurchaseCartPanel({ lines, onChange, rpc, onSubmitted, onBusyChange }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [reviewedLines, setReviewedLines] = useState<CartLine[] | null>(null);
  const confirmed = reviewedLines === lines;
  async function submit() {
    if (lock.current || !lines.length || uncertain || !confirmed) return;
    lock.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setError("");
    let ids: string[];
    try {
      ids = await submitPurchaseCart(lines, rpc);
    } catch {
      setError("تعذر تأكيد الطلب. راجع طلباتك قبل إعادة المحاولة لتجنب التكرار.");
      setUncertain(true);
      setReviewedLines(null);
      return;
    } finally {
      lock.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
    setReviewedLines(null);
    onChange([]);
    onSubmitted(ids);
  }
  return (
    <section dir="rtl" aria-label="سلة القطع">
      <h2>سلة القطع</h2>
      {!lines.length && <p>السلة فارغة</p>}
      <fieldset disabled={busy || uncertain}>
        {lines.map((line) => (
          <div key={line.offerId}>
            <strong>{line.name}</strong>
            <label>
              الكمية
              <select
                value={line.quantity}
                onChange={(event) => {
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
            <span>{(line.price * line.quantity).toLocaleString("ar")}</span>
            <button type="button" onClick={() => onChange(removeCartLine(lines, line.offerId))}>
              حذف {line.name}
            </button>
          </div>
        ))}
      </fieldset>
      <p>الإجمالي التقديري: {cartTotal(lines).toLocaleString("ar")}</p>
      <p>السعر النهائي والتوفر يخضعان لتأكيد الخادم.</p>
      {error && <p role="alert">{error}</p>}
      {uncertain && (
        <button
          type="button"
          onClick={() => {
            setUncertain(false);
            setError("");
          }}
        >
          راجعت طلباتي وأريد إعادة المحاولة
        </button>
      )}
      {confirmed && !uncertain ? (
        <div role="group" aria-label="تأكيد طلبات التوفر">
          <p>راجع الكميات والإجمالي أعلاه. هذا طلب توفر وليس دفعاً إلكترونياً.</p>
          <button type="button" disabled={busy} onClick={() => setReviewedLines(null)}>
            رجوع للتعديل
          </button>
          <button type="button" disabled={busy || !lines.length} onClick={() => void submit()}>
            {busy ? "جارٍ الإرسال" : "تأكيد إرسال طلبات التوفر"}
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={busy || uncertain || !lines.length}
          onClick={() => setReviewedLines(lines)}
        >
          مراجعة الطلب قبل الإرسال
        </button>
      )}
    </section>
  );
}
