import type { DeliveryAddress as Address } from "@/lib/checkout";

export function DeliveryAddress({ address }: { address?: Address | null | undefined }) {
  if (!address) return null;
  return (
    <address
      className="space-y-1 rounded-lg bg-muted p-3 text-sm not-italic"
      aria-label="عنوان التسليم"
    >
      <p className="font-bold">عنوان التسليم: {address.label}</p>
      <p>
        {address.recipient} · <span dir="ltr">{address.phone}</span>
      </p>
      <p>
        {address.city} — {address.street}
      </p>
      {address.notes && <p>{address.notes}</p>}
    </address>
  );
}
