export function normalizePhone(raw: string): string {
  const phone = raw
    .trim()
    .replace(/[٠-٩]/g, (value) => String("٠١٢٣٤٥٦٧٨٩".indexOf(value)))
    .replace(/[۰-۹]/g, (value) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(value)))
    .replace(/[\s()-]/g, "");
  if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) throw new Error("Phone must include country code");
  return phone;
}
