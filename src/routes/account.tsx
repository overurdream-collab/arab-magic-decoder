import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { AuthBox, useSession } from "@/components/AuthBox";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/account")({
  validateSearch: z.object({ recovery: z.coerce.string().optional() }),
  head: () => ({ meta: [{ title: "حسابي — قِطَع" }, { name: "robots", content: "noindex" }] }),
  component: AccountPage,
});
const input = "block w-full rounded-lg border bg-background p-2";
function AccountPage() {
  const { session, ready } = useSession();
  const { recovery } = Route.useSearch();
  return (
    <main className="mx-auto max-w-xl space-y-5 px-4 py-8">
      <h1 className="text-3xl font-black">حسابي</h1>
      {!ready ? (
        <p>جارٍ التحميل…</p>
      ) : session ? (
        <>
          <p dir="ltr" className="text-sm">
            {session.user.email ?? session.user.phone}
          </p>
          {recovery === "1" && <PasswordReset key={session.user.id} />}
          <Profile key={session.user.id} userId={session.user.id} />
          <button
            className="rounded-lg border px-4 py-2"
            type="button"
            onClick={() => void supabase.auth.signOut()}
          >
            تسجيل الخروج
          </button>
        </>
      ) : (
        <>
          {recovery && (
            <p role="alert">
              رابط الاستعادة غير صالح أو انتهت صلاحيته. اطلب رابطاً جديداً عبر «نسيت كلمة المرور؟».
            </p>
          )}
          <AuthBox redirectPath="/account" />
        </>
      )}
    </main>
  );
}
function PasswordReset() {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const navigate = useNavigate();
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (password !== confirmation) {
      setMessage("كلمتا المرور غير متطابقتين.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        setMessage("تعذر تحديث كلمة المرور. جرّب كلمة أخرى أو اطلب رابط استعادة جديداً.");
        return;
      }
      setPassword("");
      setConfirmation("");
      await navigate({ to: "/account", search: {} });
      window.alert("تم تحديث كلمة المرور. يمكنك استخدامها عند تسجيل الدخول.");
    } catch {
      setMessage("تعذر الاتصال. حاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void save(event)} className="space-y-3 rounded-xl border p-4">
      <h2 className="font-bold">اختيار كلمة مرور جديدة</h2>
      <fieldset disabled={busy} className="space-y-3">
        <label className="block">
          كلمة المرور الجديدة
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        <label className="block">
          تأكيد كلمة المرور الجديدة
          <input
            className={input}
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
          />
        </label>
        {message && <p role="alert">{message}</p>}
        <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground">
          {busy ? "جارٍ الحفظ…" : "حفظ كلمة المرور الجديدة"}
        </button>
      </fieldset>
    </form>
  );
}
function Profile({ userId }: { userId: string }) {
  const profile = useQuery({
    queryKey: ["profile", userId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("full_name,phone,city,updated_at")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  if (profile.isLoading) return <p>جارٍ تحميل الملف…</p>;
  if (profile.isError)
    return (
      <div role="alert">
        تعذر تحميل الملف.{" "}
        <button type="button" onClick={() => void profile.refetch()}>
          إعادة المحاولة
        </button>
      </div>
    );
  return (
    <ProfileForm
      key={userId}
      userId={userId}
      initial={profile.data ?? { full_name: null, phone: null, city: null }}
    />
  );
}
function ProfileForm({
  userId,
  initial,
}: {
  userId: string;
  initial: { full_name: string | null; phone: string | null; city: string | null };
}) {
  const [form, setForm] = useState({
    full_name: initial.full_name ?? "",
    phone: initial.phone ?? "",
    city: initial.city ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const qc = useQueryClient();
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    const name = form.full_name.trim();
    const phone = form.phone.trim();
    if (name.length < 2 || name.length > 120) {
      setMessage("أدخل اسماً صحيحاً من حرفين إلى 120 حرفاً.");
      return;
    }
    if (phone && !/^\+?[0-9]{7,20}$/.test(phone)) {
      setMessage("أدخل رقم تواصل صحيحاً.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabase
        .from("profiles")
        .update({
          full_name: name,
          phone: phone || null,
          city: form.city.trim() || null,
        })
        .eq("id", userId)
        .select("id")
        .single();
      if (error) throw error;
      setMessage("تم حفظ بيانات الحساب.");
      await qc.invalidateQueries({ queryKey: ["profile", userId] });
    } catch {
      setMessage("تعذر حفظ البيانات. حاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void save(event)} className="space-y-3 rounded-xl border p-4">
      <h2 className="font-bold">الملف الشخصي</h2>
      <fieldset disabled={busy} className="space-y-3">
        <label className="block">
          الاسم الكامل
          <input
            className={input}
            required
            minLength={2}
            maxLength={120}
            autoComplete="name"
            value={form.full_name}
            onChange={(event) => setForm({ ...form, full_name: event.target.value })}
          />
        </label>
        <label className="block">
          رقم التواصل
          <input
            className={input}
            type="tel"
            pattern={"\\+?[0-9]{7,20}"}
            autoComplete="tel"
            value={form.phone}
            onChange={(event) => setForm({ ...form, phone: event.target.value })}
          />
        </label>
        <label className="block">
          المدينة
          <input
            className={input}
            maxLength={100}
            autoComplete="address-level2"
            value={form.city}
            onChange={(event) => setForm({ ...form, city: event.target.value })}
          />
        </label>
        <p className="text-sm text-muted-foreground">
          رقم التواصل في الملف لا يفعّل الدخول برقم الهاتف أو يتحقق من ملكيته.
        </p>
        {message && <p role="status">{message}</p>}
        <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground">
          {busy ? "جارٍ الحفظ…" : "حفظ بيانات الحساب"}
        </button>
      </fieldset>
    </form>
  );
}
