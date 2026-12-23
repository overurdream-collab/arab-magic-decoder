import { createFileRoute, Outlet, useRouterState } from "@tanstack/react-router";
import { AuthBox, useSession } from "@/components/AuthBox";
import { FinancePanel } from "@/components/FinancePanel";

export const Route = createFileRoute("/finance")({
  head: () => ({
    meta: [{ title: "المستندات والمالية — قِطَع" }, { name: "robots", content: "noindex" }],
  }),
  component: FinancePage,
});
function FinancePage() {
  const { session, ready } = useSession();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  if (import.meta.env["VITE_FINANCE_ENABLED"] !== "true")
    return (
      <main className="mx-auto max-w-5xl p-8">
        الدورة المستندية والمالية غير مفعلة على هذه النسخة.
      </main>
    );
  if (!ready) return <main className="p-8">جارٍ تحميل الحساب…</main>;
  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 py-8" dir="rtl">
      <h1 className="text-3xl font-black">المستندات والمالية</h1>
      {!session ? (
        <AuthBox title="سجل الدخول لعرض مستنداتك" redirectPath={pathname} />
      ) : pathname.replace(/\/$/, "") === "/finance" ? (
        <FinancePanel key={session.user.id} userId={session.user.id} />
      ) : (
        <Outlet />
      )}
    </main>
  );
}
