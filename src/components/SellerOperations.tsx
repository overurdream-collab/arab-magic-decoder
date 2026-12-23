import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";
const daySchema = z.object({
  day: z.number().int().min(0).max(6),
  closed: z.boolean(),
  open: z.string(),
  close: z.string(),
});
const settingsSchema = z.object({
  name: z.string(),
  city: z.string(),
  district: z.string(),
  phone: z.string(),
  low_stock_threshold: z.number().int(),
  opening_hours: z.array(daySchema),
});
const schema = z.object({
  offers: z.number(),
  active_offers: z.number(),
  out_of_stock: z.number(),
  low_stock_count: z.number(),
  requested: z.number(),
  accepted: z.number(),
  fulfilled: z.number(),
  settings: settingsSchema,
  low_stock: z.array(z.object({ id: z.string(), name_ar: z.string(), stock_qty: z.number() })),
});
const days = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
export function SellerOperations({ sellerId }: { sellerId: string }) {
  const [editing, setEditing] = useState(false);
  const query = useQuery({
    queryKey: ["seller-overview", sellerId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_seller_overview", { _seller_id: sellerId });
      if (error) throw error;
      return schema.parse(data);
    },
    refetchInterval: 30000,
  });
  if (query.isLoading) return <p>جارٍ تحميل مؤشرات المتجر…</p>;
  if (query.isError || !query.data)
    return (
      <div role="alert">
        تعذر تحميل مؤشرات المتجر.{" "}
        <button type="button" onClick={() => void query.refetch()}>
          إعادة تحميل المؤشرات
        </button>
      </div>
    );
  const data = query.data;
  const metrics = [
    ["العروض النشطة", data.active_offers],
    ["عروض نفدت", data.out_of_stock],
    ["طلبات بانتظار الرد", data.requested],
    ["طلبات محجوزة", data.accepted],
    ["طلبات مجهزة", data.fulfilled],
  ] as const;
  return (
    <section aria-label="تشغيل المتجر" className="space-y-4 rounded-xl border p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-bold">مؤشرات المتجر</h2>
        <button
          type="button"
          className="rounded-lg border px-3 py-2"
          onClick={() => setEditing(!editing)}
        >
          {editing ? "إغلاق الإعدادات" : "إعدادات المتجر"}
        </button>
      </div>
      <p className="text-sm text-muted-foreground">
        أعداد تخص متجرك وجميع طلباته المسجلة. التجهيز لا يثبت التسليم، وهذه ليست بيانات إيرادات أو
        تحصيل.
      </p>
      <dl className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {metrics.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-muted p-3">
            <dt className="text-sm">{label}</dt>
            <dd className="text-2xl font-bold">{value}</dd>
          </div>
        ))}
      </dl>
      <h3 className="font-bold">
        تنبيهات المخزون: {data.low_stock_count} عرض عند حد {data.settings.low_stock_threshold} أو
        أقل
      </h3>
      {data.low_stock.length ? (
        <ul className="space-y-1 text-sm">
          {data.low_stock.map((offer) => (
            <li key={offer.id}>
              {offer.name_ar} — المتاح: {offer.stock_qty}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm">لا توجد عروض نشطة عند حد التنبيه.</p>
      )}
      {data.low_stock_count > 50 && <p>تظهر أول 50 نتيجة؛ راجع قائمة العروض الكاملة.</p>}
      {editing && <SettingsForm sellerId={sellerId} initial={data.settings} />}
    </section>
  );
}
function SettingsForm({
  sellerId,
  initial,
}: {
  sellerId: string;
  initial: z.infer<typeof settingsSchema>;
}) {
  const [form, setForm] = useState({
    ...initial,
    opening_hours:
      initial.opening_hours.length === 7
        ? initial.opening_hours
        : days.map((_, day) => ({ day, closed: true, open: "09:00", close: "18:00" })),
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const qc = useQueryClient();
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (form.opening_hours.some((day) => !day.closed && day.open >= day.close)) {
      setMessage("وقت الإغلاق يجب أن يكون بعد وقت الفتح لكل يوم عمل.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const { error } = await supabase.rpc("save_seller_settings", {
        _seller_id: sellerId,
        _settings: form,
      });
      if (error) throw error;
      setMessage("تم حفظ إعدادات المتجر.");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["seller-overview", sellerId] }),
        qc.invalidateQueries({ queryKey: ["my-seller"] }),
      ]);
    } catch {
      setMessage("تعذر حفظ الإعدادات. تحقق من الحقول وحاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      onSubmit={(event) => void save(event)}
      className="space-y-3 border-t pt-4"
      aria-label="إعدادات المتجر"
    >
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        {(
          [
            ["name", "اسم المتجر", 120],
            ["city", "مدينة المتجر", 100],
            ["district", "الحي", 150],
            ["phone", "هاتف المتجر", 21],
          ] as const
        ).map(([key, label, max]) => (
          <label key={key}>
            {label}
            <input
              className="block w-full rounded-lg border bg-background p-2"
              required={key !== "district"}
              maxLength={max}
              minLength={key === "phone" ? 7 : key === "district" ? 0 : 2}
              type={key === "phone" ? "tel" : "text"}
              pattern={key === "phone" ? "\\+?[0-9]{7,20}" : undefined}
              value={form[key]}
              onChange={(event) => setForm({ ...form, [key]: event.target.value })}
            />
          </label>
        ))}
        <label>
          حد تنبيه المخزون
          <input
            className="block w-full rounded-lg border bg-background p-2"
            type="number"
            required
            min={0}
            max={1000}
            step={1}
            value={form.low_stock_threshold}
            onChange={(event) =>
              setForm({ ...form, low_stock_threshold: Number(event.target.value) })
            }
          />
        </label>
        <div className="space-y-3 sm:col-span-2">
          <h3 className="font-bold">ساعات العمل الأسبوعية</h3>
          {form.opening_hours.map((day, index) => (
            <div key={day.day} className="flex flex-wrap items-center gap-3">
              <span className="w-20">{days[day.day]}</span>
              <label>
                <input
                  type="checkbox"
                  checked={day.closed}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      opening_hours: form.opening_hours.map((item, i) =>
                        i === index ? { ...item, closed: event.target.checked } : item,
                      ),
                    })
                  }
                />
                مغلق {days[day.day]}
              </label>
              <label>
                فتح {days[day.day]}
                <input
                  type="time"
                  required
                  disabled={day.closed || busy}
                  value={day.open}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      opening_hours: form.opening_hours.map((item, i) =>
                        i === index ? { ...item, open: event.target.value } : item,
                      ),
                    })
                  }
                />
              </label>
              <label>
                إغلاق {days[day.day]}
                <input
                  type="time"
                  required
                  disabled={day.closed || busy}
                  value={day.close}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      opening_hours: form.opening_hours.map((item, i) =>
                        i === index ? { ...item, close: event.target.value } : item,
                      ),
                    })
                  }
                />
              </label>
            </div>
          ))}
        </div>
        {message && (
          <p role="status" className="sm:col-span-2">
            {message}
          </p>
        )}
        <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground">
          {busy ? "جارٍ الحفظ…" : "حفظ إعدادات المتجر"}
        </button>
      </fieldset>
    </form>
  );
}
