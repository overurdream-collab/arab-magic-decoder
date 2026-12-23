import { chromium } from "playwright";
import assert from "node:assert/strict";

const base = process.env.BASE_URL ?? "http://127.0.0.1:4173";
const partId = "93000000-0000-4000-8000-000000000001";
const buyer = { email: "buyer.e2e@qitaa.test", password: "Qitaa-E2E-Buyer-2026!" };
const seller = { email: "seller.e2e@qitaa.test", password: "Qitaa-E2E-Seller-2026!" };
const outsider = { email: "outsider.e2e@qitaa.test", password: "Qitaa-E2E-Outsider-2026!" };

async function login(page, credentials, path) {
  await page.goto(`${base}${path}`);
  await page.getByPlaceholder("البريد الإلكتروني").fill(credentials.email);
  await page.getByPlaceholder("كلمة المرور").fill(credentials.password);
  await page.getByRole("button", { name: "دخول", exact: true }).click();
  await page
    .getByText(/جارٍ التحميل|جارٍ التحقق/)
    .first()
    .waitFor({ state: "hidden", timeout: 15000 })
    .catch(() => {});
  if (path === "/orders")
    await page.getByText("لا توجد طلبات حتى الآن").waitFor({ timeout: 10000 });
  if (path === "/seller") await page.getByText("طلبات العملاء").waitFor({ timeout: 10000 });
}

const browser = await chromium.launch({ headless: true });
const diagnostics = [];
const report = [];
let buyerPage;
try {
  const buyerContext = await browser.newContext();
  buyerPage = await buyerContext.newPage();
  buyerPage.on("pageerror", (e) => diagnostics.push("PAGEERROR " + e.message));
  buyerPage.on("response", (r) => {
    if (r.status() >= 400) diagnostics.push(`HTTP ${r.status()} ${r.url()}`);
  });
  buyerPage.on("console", (m) => {
    if (m.type() === "error") diagnostics.push("CONSOLE " + m.text());
  });
  await login(buyerPage, buyer, "/orders");
  await buyerPage.goto(`${base}/part/${partId}`);
  await buyerPage.waitForTimeout(1500);
  console.log("PART_PAGE_URL", buyerPage.url());
  console.log("PART_PAGE_TEXT", (await buyerPage.locator("body").innerText()).slice(0, 5000));
  console.log("BROWSER_DIAGNOSTICS", diagnostics.join("\\n"));
  await buyerPage.getByRole("button", { name: "أضف إلى السلة" }).click();
  await buyerPage.getByRole("button", { name: "إضافة عنوان", exact: true }).click();
  await buyerPage.getByLabel("اسم العنوان", { exact: true }).fill("المنزل التجريبي");
  await buyerPage.getByLabel("اسم المستلم", { exact: true }).fill("عميل الاختبار");
  await buyerPage.getByLabel("رقم التواصل", { exact: true }).fill("777123456");
  await buyerPage.getByLabel("مدينة التسليم", { exact: true }).fill("صنعاء");
  await buyerPage
    .getByLabel("الحي والشارع وأقرب معلم", { exact: true })
    .fill("شارع الاختبار قرب المدرسة");
  await buyerPage.getByRole("button", { name: "حفظ العنوان", exact: true }).click();
  await buyerPage.getByRole("button", { name: "مراجعة الطلب قبل الإرسال" }).click();
  await buyerPage.getByRole("heading", { name: "ملخص الطلب من الخادم" }).waitFor();
  // Lose the first response AFTER the server committed, then retry the same token.
  let submissions = 0;
  let firstReceipt;
  await buyerPage.route("**/rest/v1/rpc/submit_purchase_checkout", async (route) => {
    submissions++;
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    const receipt = await response.json();
    if (submissions === 1) {
      firstReceipt = receipt;
      await route.abort("failed");
    } else {
      assert.deepEqual(
        receipt,
        firstReceipt,
        "retry must replay the same checkout, not duplicate requests",
      );
      await route.fulfill({ response });
    }
  });
  await buyerPage.getByRole("button", { name: "تأكيد إرسال طلبات التوفر" }).click();
  await buyerPage.getByRole("button", { name: "إعادة محاولة التأكيد بأمان" }).waitFor();
  assert.equal(await buyerPage.getByRole("button", { name: "رجوع للتعديل" }).isDisabled(), true);
  await buyerPage.getByRole("button", { name: "إعادة محاولة التأكيد بأمان" }).click();
  await buyerPage.waitForURL("**/orders");
  assert.equal(submissions, 2);
  report.push("PASS addressed checkout survives lost response without duplicate requests");
  await buyerPage
    .getByRole("article")
    .getByLabel("عنوان التسليم")
    .getByText("شارع الاختبار قرب المدرسة", { exact: false })
    .waitFor();
  await buyerPage.waitForTimeout(1500);
  console.log("AFTER_REQUEST_URL", buyerPage.url());
  console.log("AFTER_REQUEST_TEXT", (await buyerPage.locator("body").innerText()).slice(0, 4000));
  if (!buyerPage.url().endsWith("/orders"))
    throw new Error("Purchase request did not navigate to /orders");
  await buyerPage.getByText("بانتظار موافقة التاجر").waitFor({ timeout: 15000 });
  await buyerPage.getByRole("button", { name: "عرض سجل الطلب" }).click();
  await buyerPage.getByText("أرسل المشتري الطلب").waitFor({ timeout: 10000 });
  report.push("PASS buyer can read the request audit history");
  report.push("PASS buyer creates purchase request through part page");

  const outsiderContext = await browser.newContext();
  const outsiderPage = await outsiderContext.newPage();
  await login(outsiderPage, outsider, "/orders");
  await outsiderPage.getByText("لا توجد طلبات حتى الآن").waitFor({ timeout: 15000 });
  report.push("PASS another buyer cannot see the buyer's request");

  const sellerContext = await browser.newContext();
  const sellerPage = await sellerContext.newPage();
  await login(sellerPage, seller, "/seller");
  await sellerPage.getByText("طلبات العملاء").waitFor({ timeout: 15000 });
  await sellerPage.getByRole("heading", { name: "مؤشرات المتجر", exact: true }).waitFor();
  await sellerPage.getByRole("button", { name: "إعدادات المتجر", exact: true }).click();
  await sellerPage.getByLabel("هاتف المتجر", { exact: true }).fill("777123456");
  await sellerPage.getByLabel("حد تنبيه المخزون", { exact: true }).fill("2");
  await sellerPage.getByLabel("مغلق الأحد", { exact: true }).uncheck();
  await sellerPage.getByLabel("فتح الأحد", { exact: true }).fill("08:00");
  await sellerPage.getByLabel("إغلاق الأحد", { exact: true }).fill("17:00");
  await sellerPage.getByRole("button", { name: "حفظ إعدادات المتجر", exact: true }).click();
  await sellerPage.getByText("تم حفظ إعدادات المتجر.", { exact: true }).waitFor();
  await sellerPage.reload();
  await sellerPage.getByRole("button", { name: "إعدادات المتجر", exact: true }).click();
  assert.equal(await sellerPage.getByLabel("حد تنبيه المخزون", { exact: true }).inputValue(), "2");
  assert.equal(await sellerPage.getByLabel("فتح الأحد", { exact: true }).inputValue(), "08:00");
  assert.equal(await sellerPage.getByLabel("مغلق الأحد", { exact: true }).isChecked(), false);
  report.push("PASS private seller metrics, threshold and weekly hours persist after reload");
  await sellerPage.getByRole("button", { name: "إغلاق الإعدادات", exact: true }).click();
  await sellerPage
    .getByLabel("عنوان التسليم")
    .getByText("شارع الاختبار قرب المدرسة", { exact: false })
    .waitFor();
  await sellerPage.getByRole("button", { name: "تأكيد التوفر" }).click();
  await sellerPage.getByText("محجوز", { exact: true }).waitFor({ timeout: 15000 });
  await sellerPage.getByRole("button", { name: "عرض سجل الطلب" }).click();
  await sellerPage.getByText("وافق التاجر وحجز الكمية").waitFor({ timeout: 10000 });
  report.push("PASS verified seller can read the request audit history");
  report.push("PASS seller sees and accepts the request");

  await buyerPage.reload();
  await buyerPage.getByText("وافق التاجر وحجز الكمية").waitFor({ timeout: 15000 });
  buyerPage.once("dialog", (dialog) => dialog.accept());
  await buyerPage.getByRole("button", { name: "إلغاء الطلب" }).click();
  await buyerPage.getByText("أُلغي الطلب").waitFor({ timeout: 15000 });
  report.push("PASS buyer cancels accepted request");

  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await login(
    adminPage,
    { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD },
    "/admin",
  );
  await adminPage.getByRole("button", { name: "الطلبات", exact: true }).click();
  await adminPage.getByText("طلبات توفر القطع").waitFor({ timeout: 15000 });
  await adminPage
    .getByLabel("عنوان التسليم")
    .getByText("شارع الاختبار قرب المدرسة", { exact: false })
    .waitFor();
  await adminPage.getByText("أُلغي الطلب").waitFor({ timeout: 15000 });
  await adminPage.getByRole("button", { name: "عرض سجل الطلب" }).click();
  await adminPage.getByText("ألغى المشتري الطلب").waitFor({ timeout: 10000 });
  report.push("PASS admin can monitor request status and audit history");

  await adminPage.getByRole("button", { name: "طلبات التجار", exact: true }).click();
  const pendingApplication = adminPage.getByRole("row").filter({ hasText: "E2E Audit Shop" });
  await pendingApplication.getByRole("button", { name: /عرض سجل/ }).click();
  await adminPage.getByText("أُرسل طلب التاجر").waitFor({ timeout: 10000 });
  await adminPage.getByText(/المنفذ:/).waitFor({ timeout: 10000 });
  await pendingApplication.getByRole("button", { name: "موافقة" }).click();
  await adminPage.getByText("تمت الموافقة وإنشاء متجر موثّق.").waitFor({ timeout: 10000 });
  await adminPage.getByRole("combobox").selectOption("approved");
  await adminPage.getByText("تمت الموافقة على طلب التاجر").waitFor({ timeout: 10000 });
  report.push("PASS admin can review seller application submission and approval events");

  await adminPage.getByRole("button", { name: "استيراد CSV", exact: true }).click();
  await adminPage.getByText("سجل تدقيق الاستيراد الأخير").waitFor({ timeout: 10000 });
  await adminPage.getByText("تمت معاينة الدفعة").waitFor({ timeout: 10000 });
  await adminPage.getByText("تم اعتماد الدفعة").waitFor({ timeout: 10000 });
  assert.ok(
    (await adminPage.getByText(/المنفذ:/).count()) >= 2,
    "catalog audit actors are visible",
  );
  report.push("PASS admin can review catalog import staging and application events");

  await buyerContext.close();
  await outsiderContext.close();
  await sellerContext.close();
  await adminContext.close();
  console.log(report.join("\n"));
} catch (error) {
  console.error(report.join("\n"));
  throw error;
} finally {
  await browser.close();
}
