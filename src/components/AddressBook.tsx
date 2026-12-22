import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { addressSchema, type DeliveryAddress } from "@/lib/checkout";
import { DeliveryAddress as AddressSummary } from "./DeliveryAddress";

const fields = [
  ["label", "اسم العنوان", 60],
  ["recipient", "اسم المستلم", 120],
  ["phone", "رقم التواصل", 21],
  ["city", "مدينة التسليم", 100],
  ["street", "الحي والشارع وأقرب معلم", 300],
  ["notes", "ملاحظات التسليم", 500],
] as const;
type Form = Omit<DeliveryAddress, "id">;
const empty: Form = { label: "", recipient: "", phone: "", city: "", street: "", notes: "" };

export function AddressBook({
  userId,
  selectedId,
  onSelect,
  disabled = false,
}: {
  userId: string;
  selectedId?: string;
  onSelect?: (id: string) => void;
  disabled?: boolean;
}) {
  const qc = useQueryClient();
  const [editor, setEditor] = useState<{ id?: string; form: Form } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const addresses = useQuery({
    queryKey: ["addresses", userId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("list_my_addresses");
      if (error) throw error;
      return addressSchema.array().parse(data);
    },
  });
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!editor || busy || disabled) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await supabase.rpc("save_customer_address", {
        _address: editor.form,
        ...(editor.id ? { _id: editor.id } : {}),
      });
      if (error || !data) throw error;
      await qc.invalidateQueries({ queryKey: ["addresses", userId] });
      onSelect?.(data);
      setEditor(null);
    } catch {
      setError("تعذر حفظ العنوان. تحقق من الحقول والاتصال ثم أعد المحاولة.");
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    if (
      busy ||
      disabled ||
      !window.confirm("حذف العنوان المحفوظ؟ لن تتغير عناوين الطلبات السابقة.")
    )
      return;
    setBusy(true);
    setError("");
    try {
      const { error } = await supabase.rpc("delete_customer_address", { _id: id });
      if (error) throw error;
      if (id === selectedId) onSelect?.("");
      await qc.invalidateQueries({ queryKey: ["addresses", userId] });
    } catch {
      setError("تعذر حذف العنوان. حاول مرة أخرى.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label="عناوين التسليم" className="space-y-3 rounded-xl border p-4">
      <h2 className="text-lg font-bold">عناوين التسليم</h2>
      {addresses.isLoading && <p>جارٍ تحميل العناوين…</p>}
      {addresses.isError && (
        <div role="alert">
          تعذر تحميل العناوين.{" "}
          <button type="button" onClick={() => void addresses.refetch()}>
            إعادة المحاولة
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy || disabled} className="space-y-3">
        {addresses.data?.map((address) => (
          <div key={address.id} className="space-y-2">
            {onSelect && (
              <label className="flex gap-2">
                <input
                  type="radio"
                  name="delivery-address"
                  value={address.id}
                  checked={address.id === selectedId}
                  onChange={() => onSelect(address.id)}
                />
                اختيار {address.label}
              </label>
            )}
            <AddressSummary address={address} />
            <div className="flex gap-3 text-sm">
              <button
                type="button"
                onClick={() => {
                  onSelect?.("");
                  setEditor({ id: address.id, form: { ...address } });
                }}
              >
                تعديل {address.label}
              </button>
              <button type="button" onClick={() => void remove(address.id)}>
                حذف {address.label}
              </button>
            </div>
          </div>
        ))}
        {!addresses.isLoading && !addresses.isError && !addresses.data?.length && (
          <p>أضف عنواناً لتأكيد طلبك.</p>
        )}
        {!editor && (
          <button
            type="button"
            className="rounded-lg border px-3 py-2"
            onClick={() => setEditor({ form: { ...empty } })}
          >
            إضافة عنوان
          </button>
        )}
      </fieldset>
      {editor && (
        <form onSubmit={(event) => void save(event)}>
          <fieldset disabled={busy || disabled} className="grid gap-3 sm:grid-cols-2">
            {fields.map(([key, label, max]) => (
              <label key={key} className="text-sm">
                {label}
                <input
                  className="block w-full rounded-lg border bg-background p-2"
                  value={editor.form[key]}
                  required={key !== "notes"}
                  maxLength={max}
                  minLength={
                    key === "street"
                      ? 5
                      : key === "phone"
                        ? 7
                        : key === "label"
                          ? 1
                          : key === "notes"
                            ? 0
                            : 2
                  }
                  type={key === "phone" ? "tel" : "text"}
                  pattern={key === "phone" ? "\\+?[0-9]{7,20}" : undefined}
                  onChange={(event) =>
                    setEditor({ ...editor, form: { ...editor.form, [key]: event.target.value } })
                  }
                />
              </label>
            ))}
            <button className="rounded-lg bg-primary p-2 text-primary-foreground" type="submit">
              {busy ? "جارٍ الحفظ…" : "حفظ العنوان"}
            </button>
            <button type="button" onClick={() => setEditor(null)}>
              إلغاء تعديل العنوان
            </button>
          </fieldset>
        </form>
      )}
    </section>
  );
}
