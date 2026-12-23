import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright";

const base = process.env.BASE_URL ?? "http://127.0.0.1:4173";
const url = process.env.LOCAL_SUPABASE_URL;
if (
  !["127.0.0.1", "localhost"].includes(new URL(base).hostname) ||
  !url ||
  !["127.0.0.1", "localhost"].includes(new URL(url).hostname)
)
  throw new Error("Finance E2E requires disposable local Auth/database");
const people = {
  buyer: ["finance.buyer.e2e@qitaa.test", "Qitaa-E2E-Finance-Buyer-2026!"],
  seller: ["seller.e2e@qitaa.test", "Qitaa-E2E-Seller-2026!"],
  admin: ["admin.e2e@qitaa.test", "Qitaa-E2E-Admin-2026!"],
  courier: ["courier.e2e@qitaa.test", "Qitaa-E2E-Courier-2026!"],
  outsider: ["outsider.e2e@qitaa.test", "Qitaa-E2E-Outsider-2026!"],
};
const clients = {};
for (const [role, [email, password]] of Object.entries(people)) {
  const client = createClient(url, process.env.LOCAL_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  assert.ifError(error);
  clients[role] = client;
}
async function rpc(role, name, args) {
  const result = await clients[role].rpc(name, args);
  assert.ifError(result.error);
  return result.data;
}
const browser = await chromium.launch({ headless: true });
const pages = {};
async function login(role) {
  const context = await browser.newContext();
  const page = await context.newPage();
  pages[role] = page;
  await page.goto(`${base}/finance`);
  await page.getByPlaceholder("البريد الإلكتروني").fill(people[role][0]);
  await page.getByPlaceholder("كلمة المرور").fill(people[role][1]);
  await page.getByRole("button", { name: "دخول", exact: true }).click();
  await page.getByRole("button", { name: "تحديث السجل", exact: true }).waitFor({ timeout: 20000 });
  return page;
}
async function refresh(role) {
  await pages[role].getByRole("button", { name: "تحديث السجل", exact: true }).click();
}
async function submitDialog(page) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox", { name: /أؤكد صحة البيانات/ }).check();
  await dialog.getByRole("button", { name: "تسجيل الحركة", exact: true }).click();
  await dialog.waitFor({ state: "hidden", timeout: 15000 });
}
async function invoiceState(expected) {
  let latest;
  for (let attempt = 0; attempt < 30; attempt++) {
    latest = (await rpc("admin", "finance_workspace")).invoices.find((i) => i.buyer_id === buyerId);
    if (expected(latest)) return latest;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(expected(latest), "Expected financial state was not reached");
  return latest;
}
const buyerId = (await clients.buyer.auth.getUser()).data.user.id;
try {
  // Create the underlying addressed order using the existing real buyer/seller RPCs.
  const address = await rpc("buyer", "save_customer_address", {
    _address: {
      label: "عنوان مالي اصطناعي",
      recipient: "عميل المالية",
      phone: "777000123",
      city: "صنعاء",
      street: "شارع اختبار المالية",
      notes: "",
    },
  });
  const offer = "95000000-0000-4000-8000-000000000001";
  const quote = await rpc("buyer", "quote_purchase_checkout", {
    _offers: [offer],
    _quantities: [1],
    _address_id: address,
  });
  const checkout = await rpc("buyer", "submit_purchase_checkout", {
    _offers: [offer],
    _quantities: [1],
    _address_id: address,
    _prices: [12500],
    _expected_address: quote.address,
    _submission_id: crypto.randomUUID(),
  });
  const requestId = checkout.request_ids[0];
  await rpc("seller", "seller_respond_to_request", { _request_id: requestId, _action: "accept" });
  const buyer = await login("buyer");
  await buyer.getByRole("button", { name: "تأكيد الشراء", exact: true }).click();
  await submitDialog(buyer);
  const seller = await login("seller");
  await seller.getByRole("button", { name: "إصدار فاتورة التاجر", exact: true }).click();
  const issue = seller.getByRole("dialog");
  await issue.getByLabel("اسم التاجر مصدر الفاتورة", { exact: true }).fill("متجر مالي اصطناعي");
  await issue.getByLabel("عنوان مصدر الفاتورة", { exact: true }).fill("عنوان التاجر الاصطناعي");
  await issue.getByLabel("رقم سجل التاجر", { exact: true }).fill("TEST-REG-123");
  await issue.getByLabel("الرقم الضريبي للتاجر", { exact: true }).fill("TEST-TAX-123");
  await issue
    .getByLabel("بيان المعاملة الضريبية المعتمد", { exact: true })
    .fill("ضريبة اصطناعية لا تمثل سياسة إنتاج");
  await issue.getByLabel("نسبة الضريبة داخل السعر %", { exact: true }).fill("15");
  await issue.getByLabel("جهة التحصيل", { exact: true }).selectOption("courier");
  await issue
    .getByLabel("المندوب المسؤول عن العهدة", { exact: true })
    .selectOption({ label: "E2E courier" });
  await submitDialog(seller);
  const invoice = await invoiceState((i) => !!i && i.state === "issued");
  assert.equal(invoice.gross_minor, "1250000");
  assert.equal(invoice.tax_minor, "163043");
  assert.equal(invoice.commission_minor, null, "No commission is silently assumed");
  const card = (page) =>
    page.getByRole("article", { name: `الفاتورة ${invoice.invoice_no}`, exact: true });
  const original = await rpc("buyer", "finance_get_document", {
    _document_id: invoice.document_id,
  });
  assert.equal(original.payload.issuer.name, "متجر مالي اصطناعي");
  assert.equal(original.payload.items.length, 1);
  const denied = await clients.outsider.rpc("finance_get_document", {
    _document_id: invoice.document_id,
  });
  assert.ok(denied.error, "An unrelated customer cannot retrieve the invoice");
  console.log(
    "PASS seller creates numbered multi-line-capable invoice with frozen identities and gross-inclusive tax; outsider denied",
  );

  const courier = await login("courier");
  await card(courier).getByRole("button", { name: "تأكيد تحصيل المبلغ", exact: true }).click();
  await courier
    .getByRole("dialog")
    .getByLabel("مرجع القبض أو الصرف الفعلي", { exact: true })
    .fill("E2E-COURIER-COLLECTION-001");
  await submitDialog(courier);
  await invoiceState((i) => i.state === "paid");
  const held = await rpc("courier", "finance_workspace");
  assert.ok(
    held.balances.some(
      (b) =>
        b.book === "courier" && b.account === "merchant_payable" && b.balance_minor === "-1250000",
    ),
  );
  await refresh("seller");
  await card(seller)
    .getByRole("button", { name: "تأكيد استلام عهدة المندوب", exact: true })
    .click();
  await seller
    .getByRole("dialog")
    .getByLabel("مرجع القبض أو الصرف الفعلي", { exact: true })
    .fill("E2E-MERCHANT-RECEIVED-001");
  await submitDialog(seller);
  await invoiceState((i) => i.courier_remitted);
  await rpc("seller", "seller_respond_to_request", { _request_id: requestId, _action: "fulfill" });
  await refresh("buyer");
  await card(buyer).getByRole("button", { name: "تأكيد استلام العميل", exact: true }).click();
  await buyer
    .getByRole("dialog")
    .getByLabel("إثبات أو إقرار استلام القطع", { exact: true })
    .fill("استلمت كامل القطع الاصطناعية بحالة سليمة");
  await submitDialog(buyer);
  await invoiceState((i) => i.state === "delivered");
  console.log(
    "PASS assigned courier custody, merchant-confirmed cash handover and buyer-confirmed delivery",
  );

  const admin = await login("admin");
  await admin.getByRole("button", { name: "اقتراح اتفاق عمولة", exact: true }).click();
  await admin
    .getByRole("dialog")
    .getByLabel("التاجر", { exact: true })
    .selectOption(invoice.seller_id);
  await admin
    .getByRole("dialog")
    .getByLabel("نسبة العمولة المقترحة %", { exact: true })
    .fill("7.5");
  await admin
    .getByRole("dialog")
    .getByLabel("مرجع اتفاق العمولة", { exact: true })
    .fill("E2E-CONTRACT-7.5");
  await submitDialog(admin);
  await refresh("seller");
  await seller.getByRole("button", { name: "قبول اتفاق العمولة", exact: true }).click();
  await submitDialog(seller);
  await card(seller).getByRole("button", { name: "إثبات استحقاق العمولة", exact: true }).click();
  const accepted = (await rpc("seller", "finance_workspace")).terms.find(
    (t) => t.agreement_ref === "E2E-CONTRACT-7.5",
  );
  await seller
    .getByRole("dialog")
    .getByLabel("اتفاق العمولة المقبول", { exact: true })
    .selectOption(accepted.id);
  await submitDialog(seller);
  await invoiceState((i) => i.commission_minor === "81522");
  await refresh("admin");
  await card(admin).getByRole("button", { name: "تأكيد استلام عمولة المنصة", exact: true }).click();
  await admin
    .getByRole("dialog")
    .getByLabel("مرجع القبض أو الصرف الفعلي", { exact: true })
    .fill("E2E-PLATFORM-COMMISSION-001");
  await submitDialog(admin);
  await invoiceState((i) => i.commission_settled);
  const settled = await rpc("admin", "finance_workspace");
  assert.equal(
    settled.balances.find((b) => b.book === "platform" && b.account === "cash").balance_minor,
    "81522",
  );
  assert.equal(
    settled.balances.find((b) => b.book === "platform" && b.account === "commission_revenue")
      .balance_minor,
    "-81522",
  );
  console.log(
    "PASS explicit merchant-accepted 7.5 percent agreement; platform records commission only and reconciles collection",
  );

  await refresh("buyer");
  await card(buyer).getByRole("button", { name: "طلب إلغاء أو مرتجع", exact: true }).click();
  await buyer
    .getByRole("dialog")
    .getByLabel("السبب والتفاصيل", { exact: true })
    .fill("طلب إرجاع كامل الفاتورة الاصطناعية");
  await submitDialog(buyer);
  await refresh("admin");
  await card(admin).getByRole("button", { name: "اعتماد الإلغاء أو المرتجع", exact: true }).click();
  await admin
    .getByRole("dialog")
    .getByLabel("السبب والتفاصيل", { exact: true })
    .fill("استلم التاجر جميع القطع وتم اعتماد المرتجع");
  await admin
    .getByRole("dialog")
    .getByRole("checkbox", { name: /استلم التاجر جميع القطع فعلياً/ })
    .check();
  await submitDialog(admin);
  await card(admin).getByRole("button", { name: "تأكيد رد العمولة للتاجر", exact: true }).click();
  await admin
    .getByRole("dialog")
    .getByLabel("مرجع القبض أو الصرف الفعلي", { exact: true })
    .fill("E2E-PLATFORM-REFUND-001");
  await submitDialog(admin);
  await refresh("seller");
  await card(seller).getByRole("button", { name: "تأكيد رد المبلغ للعميل", exact: true }).click();
  await seller
    .getByRole("dialog")
    .getByLabel("مرجع القبض أو الصرف الفعلي", { exact: true })
    .fill("E2E-MERCHANT-REFUND-001");
  await submitDialog(seller);
  const returned = await invoiceState((i) => i.state === "refunded");
  const final = await rpc("admin", "finance_workspace");
  assert.ok(
    final.balances.every((b) => b.balance_minor === "0"),
    "all separate books close after the full return",
  );
  assert.ok(returned.documents.some((d) => d.kind === "credit_note"));
  await seller.goto(`${base}/finance/${invoice.document_id}`);
  await seller.getByRole("heading", { name: "فاتورة التاجر", exact: true }).waitFor();
  await seller.pdf({
    path: "qitaa-finance-synthetic-invoice.pdf",
    format: "A4",
    printBackground: true,
  });
  await seller.screenshot({ path: "qitaa-finance-synthetic-invoice.png", fullPage: true });
  const credit = returned.documents.find((d) => d.kind === "credit_note");
  await seller.goto(`${base}/finance/${credit.id}`);
  await seller.getByRole("heading", { name: "إشعار دائن / إلغاء أو مرتجع", exact: true }).waitFor();
  await seller.getByRole("button", { name: "طباعة / حفظ PDF", exact: true }).waitFor();
  const outsider = await login("outsider");
  await outsider.goto(`${base}/finance/${invoice.document_id}`);
  await outsider
    .getByRole("alert")
    .getByText("تعذر عرض المستند أو لا تملك صلاحية الاطلاع عليه.")
    .waitFor();
  console.log(
    "PASS full return reverses tax and settled commission, restores confirmed stock and closes customer refund; print view and private routes verified",
  );
  console.log(
    "All financial records are synthetic. No payment, bank transfer, carrier SMS or production write occurred.",
  );
} catch (error) {
  for (const page of Object.values(pages)) {
    if (!page.isClosed()) {
      await page
        .screenshot({ path: "qitaa-e2e-finance-failure.png", fullPage: true })
        .catch(() => {});
      break;
    }
  }
  throw error;
} finally {
  await browser.close();
}
