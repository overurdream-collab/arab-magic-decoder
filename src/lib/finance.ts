export const FINANCE_STATES: Record<string, string> = {
  issued: "فاتورة بانتظار التحصيل",
  paid: "تم التحصيل — بانتظار إثبات الاستلام",
  delivered: "تم الاستلام",
  void: "فاتورة ملغاة بإشعار دائن",
  refund_pending: "استرداد معتمد بانتظار الصرف",
  refunded: "اكتمل رد المبلغ",
};
export const FINANCE_DOCUMENTS: Record<string, string> = {
  invoice: "فاتورة التاجر",
  receipt: "سند قبض من العميل",
  delivery_note: "محضر استلام العميل",
  courier_remittance: "سند تسليم عهدة المندوب للتاجر",
  commission_accrual: "إثبات استحقاق العمولة",
  commission_settlement: "سند تحصيل عمولة المنصة",
  credit_note: "إشعار دائن / إلغاء أو مرتجع",
  refund_voucher: "سند رد المبلغ للعميل",
  commission_refund: "سند رد العمولة للتاجر",
  case_request: "طلب إلغاء أو مرتجع",
  case_rejection: "قرار رفض طلب الإلغاء أو المرتجع",
};
export const FINANCE_ACCOUNTS: Record<string, string> = {
  cash: "النقد المحصل",
  buyer_receivable: "ذمم العملاء",
  courier_receivable: "عهد لدى المندوبين",
  pending_sales: "مبالغ قبل إثبات التسليم",
  sales: "مبيعات التاجر بعد التسليم",
  tax_payable: "ضريبة على التاجر",
  merchant_payable: "عهد مستحقة للتجار",
  platform_payable: "عمولة مستحقة للمنصة",
  commission_expense: "عمولات على التاجر",
  seller_receivable: "عمولات مستحقة على التجار",
  commission_revenue: "إيراد عمولة المنصة",
  buyer_refund_payable: "مبالغ مستردة مستحقة للعملاء",
  seller_refund_payable: "عمولات مستردة مستحقة للتجار",
  platform_refund_receivable: "عمولات مستردة لدى المنصة",
};
/** Preserve every minor unit, including aggregates beyond Number.MAX_SAFE_INTEGER. */
export function formatMinor(value: string | number): string {
  const amount = BigInt(value);
  const absolute = amount < 0n ? -amount : amount;
  const fraction = String(absolute % 100n)
    .padStart(2, "0")
    .replace(/[0-9]/g, (digit) => String.fromCharCode(1632 + Number(digit)));
  return `${amount < 0n ? "−" : ""}${(absolute / 100n).toLocaleString("ar-YE-u-nu-arab")}٫${fraction} ر.ي`;
}
/** Percent input to basis points without binary floating-point rounding. */
export function percentToBps(value: string): number {
  const clean = value
    .trim()
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) - (digit >= "۰" ? 1776 : 1632)))
    .replace(/٫/g, ".");
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(clean))
    throw new Error("أدخل نسبة من 0 إلى 100 بخانتين عشريتين كحد أقصى.");
  const [whole, fraction = ""] = clean.split(".");
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (bps > 10000) throw new Error("النسبة تتجاوز 100٪.");
  return bps;
}
export type FinanceDocument = { id: string; document_no: string; kind: string; created_at: string };
export type FinanceInvoice = {
  id: string;
  seller_id: string;
  buyer_id: string;
  collector_id: string | null;
  collector_kind: "seller" | "courier";
  state: string;
  created_at: string;
  gross_minor: string;
  net_minor: string;
  tax_minor: string;
  commission_minor: string | null;
  commission_settled: boolean;
  commission_returned: boolean;
  refund_ready: boolean;
  courier_remitted: boolean;
  seller_name: string;
  buyer_name: string;
  invoice_no: string;
  document_id: string;
  is_buyer: boolean;
  is_seller: boolean;
  is_courier: boolean;
  cases: Array<{ id: string; reason: string; state: string; created_at: string }>;
  documents: FinanceDocument[];
};
export type FinanceTerm = {
  id: string;
  seller_id: string;
  seller_name: string;
  commission_bps: number;
  agreement_ref: string;
  accepted_at: string | null;
  created_at: string;
};
export type FinanceEligible = {
  checkout_id: string;
  seller_id: string;
  buyer_id: string;
  seller_name: string;
  request_ids: string[];
  gross_minor: string;
  purchase_confirmed?: boolean;
  address_snapshot?: import("./checkout").DeliveryAddress;
  items: Array<{ id: string; name: string; qty: number; price_yer: number }>;
};
export type FinanceWorkspace = {
  enabled: boolean;
  is_admin: boolean;
  invoices: FinanceInvoice[];
  terms: FinanceTerm[];
  sellers: Array<{ id: string; name: string; city: string }>;
  couriers: Array<{ id: string; name: string }>;
  eligible: FinanceEligible[];
  purchase_confirmations: FinanceEligible[];
  balances: Array<{
    book: string;
    owner_id: string;
    account: string;
    debit_minor: string;
    credit_minor: string;
    balance_minor: string;
  }>;
};
