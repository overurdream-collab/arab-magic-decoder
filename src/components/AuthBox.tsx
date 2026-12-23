import { PhoneAuth } from "./PhoneAuth";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

const input = "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm";
const btn =
  "rounded-lg bg-primary px-4 py-2 text-sm font-bold text-primary-foreground disabled:opacity-50";

export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (mounted) {
        setSession(data.session);
        setReady(true);
      }
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => {
      if (mounted) {
        setSession(s);
        setReady(true);
      }
    });
    return () => {
      mounted = false;
      data.subscription.unsubscribe();
    };
  }, []);
  return { session, ready };
}

export function AuthBox({
  title = "سجّل الدخول للمتابعة",
  redirectPath = "/",
}: {
  title?: string;
  redirectPath?: string;
}) {
  const [phoneMode, setPhoneMode] = useState(false);
  const [mode, setMode] = useState<"in" | "up" | "reset">("in");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  function changeMode(next: typeof mode) {
    setMode(next);
    setMsg("");
    setPw("");
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg("");
    try {
      if (mode === "reset") {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: `${window.location.origin}/account?recovery=1`,
        });
        if (error) throw error;
        setMsg(
          "إذا كان البريد مسجلاً فسيصلك رابط استعادة كلمة المرور. تحقق من بريدك ومجلد الرسائل غير المرغوب فيها.",
        );
      } else {
        const result =
          mode === "in"
            ? await supabase.auth.signInWithPassword({ email: email.trim(), password: pw })
            : await supabase.auth.signUp({
                email: email.trim(),
                password: pw,
                options: {
                  data: { full_name: name.trim() },
                  emailRedirectTo: `${window.location.origin}${redirectPath}`,
                },
              });
        if (result.error) {
          setMsg(
            mode === "in"
              ? "تعذر تسجيل الدخول. تحقق من البريد وكلمة المرور وحاول مرة أخرى."
              : "تعذر إنشاء الحساب. تحقق من البيانات وحاول مرة أخرى.",
          );
        } else if (mode === "up" && !result.data.session)
          setMsg("تم إنشاء الحساب — تحقق من بريدك لتأكيده ثم سجّل الدخول.");
      }
    } catch {
      setMsg("تعذر الاتصال بخدمة الحساب. تحقق من اتصالك وحاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  }
  if (phoneMode) return <PhoneAuth onBack={() => setPhoneMode(false)} />;
  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="mx-auto max-w-sm space-y-3 rounded-2xl border bg-card p-6"
    >
      <h2 className="font-bold">
        {mode === "in" ? title : mode === "up" ? "إنشاء حساب جديد" : "استعادة كلمة المرور"}
      </h2>
      <fieldset disabled={busy} className="space-y-3">
        {mode === "up" && (
          <input
            className={input}
            placeholder="الاسم"
            aria-label="الاسم"
            autoComplete="name"
            required
            minLength={2}
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
        <input
          className={input}
          type="email"
          required
          autoComplete="email"
          placeholder="البريد الإلكتروني"
          aria-label="البريد الإلكتروني"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          dir="ltr"
        />
        {mode !== "reset" && (
          <input
            className={input}
            type="password"
            required
            minLength={mode === "up" ? 8 : 6}
            autoComplete={mode === "up" ? "new-password" : "current-password"}
            placeholder="كلمة المرور"
            aria-label="كلمة المرور"
            value={pw}
            onChange={(event) => setPw(event.target.value)}
            dir="ltr"
          />
        )}
        {msg && (
          <p role="status" className="text-sm text-muted-foreground">
            {msg}
          </p>
        )}
        <button className={`${btn} w-full`} type="submit">
          {busy
            ? "جارٍ المتابعة…"
            : mode === "in"
              ? "دخول"
              : mode === "up"
                ? "تسجيل"
                : "إرسال رابط الاستعادة"}
        </button>
        {import.meta.env["VITE_PHONE_OTP_ENABLED"] === "true" && (
          <button
            type="button"
            className="w-full rounded-lg border p-2 text-sm"
            onClick={() => setPhoneMode(true)}
          >
            الدخول برقم الهاتف
          </button>
        )}
        {mode === "reset" ? (
          <button
            type="button"
            className="w-full text-sm text-primary"
            onClick={() => changeMode("in")}
          >
            العودة لتسجيل الدخول
          </button>
        ) : (
          <>
            <button
              type="button"
              className="w-full text-sm text-primary"
              onClick={() => changeMode(mode === "in" ? "up" : "in")}
            >
              {mode === "in" ? "ليس لديك حساب؟ أنشئ حسابًا" : "لديك حساب؟ سجّل الدخول"}
            </button>
            {mode === "in" && (
              <button
                type="button"
                className="w-full text-sm text-primary"
                onClick={() => changeMode("reset")}
              >
                نسيت كلمة المرور؟
              </button>
            )}
          </>
        )}
      </fieldset>
    </form>
  );
}
