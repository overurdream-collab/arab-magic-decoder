import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { usePurchaseCart } from "./__root";
import { PurchaseCartPanel } from "@/components/PurchaseCartPanel";
import { putCartLine } from "@/lib/purchase-cart";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, MapPin, Package, Star, Truck } from "lucide-react";
import { CONDITION, QUALITY, fetchPart, fmtYER } from "@/lib/catalog";

export const Route = createFileRoute("/part/$id")({
  head: () => ({
    meta: [
      { title: "تفاصيل القطعة ومقارنة الأسعار — قِطَع" },
      { name: "description", content: "مواصفات القطعة والسيارات المتوافقة ومقارنة أسعار التجار." },
      { property: "og:title", content: "تفاصيل القطعة — قِطَع" },
      { property: "og:description", content: "قارن أسعار التجار للقطعة نفسها." },
    ],
  }),
  component: PartPage,
});

function PartPage() {
  const { id } = Route.useParams();
  const navigate = useNavigate();
  const { cart, setCart } = usePurchaseCart();
  const [requestQuantities, setRequestQuantities] = useState<Record<string, number>>({});
  const [requestMessage, setRequestMessage] = useState("");
  const [cartBusy, setCartBusy] = useState(false);

  async function submitBatch(args: { _offers: string[]; _quantities: number[] }) {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) throw new Error("Authentication required");
    return supabase.rpc("create_purchase_request_batch", args);
  }
  const {
    data: p,
    isLoading,
    isError,
    refetch,
  } = useQuery({ queryKey: ["part", id], queryFn: () => fetchPart(id) });
  if (isLoading) return <p className="p-10 text-center text-muted-foreground">جارٍ التحميل…</p>;
  if (isError)
    return (
      <div className="p-10">
        <p role="alert" className="text-destructive">
          تعذر تحميل تفاصيل القطعة.
        </p>
        <button
          type="button"
          className="mt-3 rounded-lg border px-3 py-2"
          onClick={() => void refetch()}
        >
          إعادة المحاولة
        </button>
      </div>
    );
  if (!p)
    return (
      <p className="p-10 text-center">
        القطعة غير موجودة.{" "}
        <Link to="/catalog" className="text-primary">
          عودة للكتالوج
        </Link>
      </p>
    );
  const offers = [...p.seller_offers]
    .filter((o) => o.is_active)
    .sort((a, b) => {
      const availability = Number(b.stock_qty > 0) - Number(a.stock_qty > 0);
      return availability || Number(a.price_yer) - Number(b.price_yer);
    });
  const cheapestAvailable = offers.find((o) => o.stock_qty > 0)?.id;
  const specs = Object.entries((p.specs ?? {}) as Record<string, unknown>);

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div className="grid gap-8 md:grid-cols-[1fr_1.4fr]">
        <div className="grid h-64 place-items-center overflow-hidden rounded-2xl bg-accent text-primary">
          {p.image_url ? (
            <img
              src={p.image_url}
              alt={p.name_ar}
              loading="lazy"
              className="h-full w-full object-contain"
            />
          ) : (
            <Package className="h-24 w-24" />
          )}
        </div>
        <div>
          <span className="text-sm text-muted-foreground">{p.categories?.name_ar}</span>
          <h1 className="text-3xl font-black">{p.name_ar}</h1>
          <p className="text-muted-foreground" dir="ltr">
            {p.name_en}
          </p>
          <p className="mt-3 text-sm">
            رقم OEM:{" "}
            <b className="font-mono" dir="ltr">
              {p.oem_number}
            </b>
          </p>
          {p.alt_numbers.length > 0 && (
            <p className="text-sm text-muted-foreground">
              أرقام بديلة:{" "}
              <span className="font-mono" dir="ltr">
                {p.alt_numbers.join(" · ")}
              </span>
            </p>
          )}
          {p.description_ar && <p className="mt-3">{p.description_ar}</p>}
          {specs.length > 0 && (
            <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
              {specs.map(([k, v]) => (
                <div key={k} className="rounded-lg bg-card p-2">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="font-semibold">{String(v)}</dd>
                </div>
              ))}
            </dl>
          )}
          <h3 className="mt-5 font-bold">السيارات المرشحة لهذه القطعة (بيانات أولية)</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            توافق السيارة ودرجة جودة القطعة لم يتم التحقق منهما من مصدر مصنع رسمي. أكّد رقم القطعة
            والهيكل مع البائع قبل الشراء.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {p.part_fitments.map((f, i) => (
              <span
                key={i}
                className="rounded-full bg-secondary px-3 py-1 text-xs text-secondary-foreground"
              >
                {f.vehicle_models?.vehicle_makes?.name_ar} {f.vehicle_models?.name_ar} {f.year_from}
                –{f.year_to}
              </span>
            ))}
          </div>
        </div>
      </div>

      <h2 className="mb-3 mt-10 text-2xl font-black">مقارنة أسعار التجار ({offers.length})</h2>
      {requestMessage && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {requestMessage}
        </p>
      )}
      <p className="mb-4 text-sm text-muted-foreground">
        الطلب طلب توفر من التاجر، وليس عملية دفع أو شراء إلكتروني مؤكدة.
      </p>
      {offers.length === 0 && (
        <p className="text-muted-foreground">لا توجد عروض من تجار معتمدين لهذه القطعة حالياً.</p>
      )}
      <div className="space-y-3">
        {offers.map((o) => (
          <div
            key={o.id}
            className={`flex flex-wrap items-center gap-4 rounded-xl border bg-card p-4 ${o.id === cheapestAvailable ? "border-primary" : ""}`}
          >
            <div className="min-w-48 flex-1">
              <div className="flex items-center gap-1 font-bold">
                {o.sellers?.name}
                {o.sellers?.is_verified && <BadgeCheck className="h-4 w-4 text-primary" />}
              </div>
              <div className="flex gap-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <MapPin className="h-3 w-3" />
                  {o.sellers?.city}
                </span>
                <span className="flex items-center gap-1">
                  <Star className="h-3 w-3" />
                  {o.sellers?.rating}
                </span>
              </div>
            </div>
            <span className="rounded-md bg-accent px-2 py-1 text-xs font-semibold">
              {CONDITION[o.condition] ?? o.condition}
            </span>
            <span className="rounded-md bg-muted px-2 py-1 text-xs">
              {QUALITY[o.quality_grade] ?? o.quality_grade}
            </span>
            <span className="text-xs text-muted-foreground">
              {o.warranty_months ? `ضمان ${o.warranty_months} شهر` : "بدون ضمان"}
            </span>
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Truck className="h-3 w-3" />
              {o.delivery_days} يوم
            </span>
            <b className="text-lg text-primary">{fmtYER(Number(o.price_yer))}</b>
            {o.id === cheapestAvailable && (
              <span className="text-xs font-bold text-primary">الأرخص من المتوفر</span>
            )}
            <span className="text-xs text-muted-foreground">
              {o.stock_qty > 0 ? `متوفر: ${o.stock_qty}` : "نفد المخزون"}
            </span>
            {o.stock_qty > 0 &&
              Number.isInteger(requestQuantities[o.id] ?? 1) &&
              (requestQuantities[o.id] ?? 1) >= 1 &&
              (requestQuantities[o.id] ?? 1) <= Math.min(20, o.stock_qty) && (
                <span className="text-sm">
                  الإجمالي التقديري: {fmtYER(Number(o.price_yer) * (requestQuantities[o.id] ?? 1))}
                </span>
              )}
            <label className="flex items-center gap-2 text-sm">
              الكمية
              <input
                type="number"
                min={1}
                max={Math.min(20, o.stock_qty)}
                step={1}
                value={requestQuantities[o.id] ?? 1}
                disabled={cartBusy || o.stock_qty < 1}
                onChange={(event) => {
                  const quantity = Number(event.target.value);
                  setRequestQuantities((previous) => ({ ...previous, [o.id]: quantity }));
                }}
                aria-label={`كمية الطلب من ${o.sellers?.name ?? "التاجر"}`}
                className="w-20 rounded-lg border bg-background px-2 py-2"
              />
            </label>
            <button
              className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50"
              disabled={
                cartBusy ||
                o.stock_qty < 1 ||
                !Number.isInteger(requestQuantities[o.id] ?? 1) ||
                (requestQuantities[o.id] ?? 1) < 1 ||
                (requestQuantities[o.id] ?? 1) > Math.min(20, o.stock_qty)
              }
              onClick={() => {
                try {
                  setCart(
                    putCartLine(cart, {
                      offerId: o.id,
                      name: p.name_ar + " — " + (o.sellers?.name ?? "التاجر"),
                      price: Number(o.price_yer),
                      stock: o.stock_qty,
                      quantity: requestQuantities[o.id] ?? 1,
                    }),
                  );
                  setRequestMessage("");
                } catch {
                  setRequestMessage("تعذر إضافة العرض إلى السلة. تحقق من الكمية وعدد العروض.");
                }
              }}
            >
              {o.stock_qty < 1 ? "غير متوفر" : "أضف إلى السلة"}
            </button>
          </div>
        ))}
      </div>
      <PurchaseCartPanel
        lines={cart}
        onChange={setCart}
        rpc={submitBatch}
        onBusyChange={setCartBusy}
        onSubmitted={() => {
          void navigate({ to: "/orders" });
        }}
      />
    </main>
  );
}
