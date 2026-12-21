import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { normalizePhone } from "@/lib/phone-auth";
export function PhoneAuth({ onBack }: { onBack: () => void }) {
  const [phone, setPhone] = useState("");
  const [sentTo, setSentTo] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [retryAt, setRetryAt] = useState(0);
  async function send(event?: React.FormEvent) {
    event?.preventDefault();
    if (busy) return;
    if (Date.now() < retryAt) {
      setMessage("انتظر دقيقة بين طلبات إرسال الرمز.");
      return;
    }
    let normalized: string;
    try {
      normalized = normalizePhone(phone);
    } catch {
      setMessage("أدخل رقم الهاتف كاملاً مع رمز الدولة، مثل +967 ثم رقمك.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.auth.signInWithOtp({
        phone: normalized,
        options: { channel: "sms", shouldCreateUser: true },
      });
      if (error) throw error;
      setSentTo(normalized);
      setCode("");
      setRetryAt(Date.now() + 60000);
      setMessage("طُلب إرسال رمز التحقق. أدخله عند وصول الرسالة.");
    } catch {
      setMessage("تعذر إرسال الرمز حالياً. انتظر قليلاً ثم حاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  }
  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !sentTo) return;
    if (!/^[0-9]{6}$/.test(code)) {
      setMessage("أدخل رمز التحقق المكون من ستة أرقام.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.auth.verifyOtp({ phone: sentTo, token: code, type: "sms" });
      if (error) throw error;
      setCode("");
    } catch {
      setMessage("الرمز غير صحيح أو انتهت صلاحيته. تحقق منه أو اطلب رمزاً جديداً.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="mx-auto max-w-sm space-y-3 rounded-2xl border bg-card p-6"
      aria-label="الدخول برقم الهاتف"
    >
      <h2 className="font-bold">الدخول برقم الهاتف</h2>
      {!sentTo ? (
        <form onSubmit={(event) => void send(event)} className="space-y-3">
          <label>
            رقم الهاتف مع رمز الدولة
            <input
              type="tel"
              dir="ltr"
              autoComplete="tel"
              required
              maxLength={30}
              value={phone}
              disabled={busy}
              className="block w-full rounded-lg border bg-background p-2"
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-primary p-2 text-primary-foreground"
          >
            {busy ? "جارٍ الطلب…" : "إرسال رمز التحقق"}
          </button>
        </form>
      ) : (
        <form onSubmit={(event) => void verify(event)} className="space-y-3">
          <p>
            رقم الهاتف: <span dir="ltr">{sentTo}</span>
          </p>
          <label>
            رمز التحقق
            <input
              autoComplete="one-time-code"
              inputMode="numeric"
              dir="ltr"
              maxLength={6}
              required
              pattern="[0-9]{6}"
              value={code}
              disabled={busy}
              className="block w-full rounded-lg border bg-background p-2"
              onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, ""))}
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-primary p-2 text-primary-foreground"
          >
            {busy ? "جارٍ التحقق…" : "تأكيد رمز التحقق"}
          </button>
          <button
            type="button"
            disabled={busy}
            className="block text-sm text-primary"
            onClick={() => void send()}
          >
            إعادة إرسال الرمز
          </button>
          <button
            type="button"
            disabled={busy}
            className="block text-sm"
            onClick={() => {
              setSentTo("");
              setCode("");
              setMessage("");
            }}
          >
            تغيير رقم الهاتف
          </button>
        </form>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      <button type="button" disabled={busy} className="text-sm text-primary" onClick={onBack}>
        العودة للدخول بالبريد
      </button>
    </section>
  );
}
