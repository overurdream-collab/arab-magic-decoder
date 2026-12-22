import { chromium } from "playwright";
import assert from "node:assert/strict";
const base = process.env.BASE_URL ?? "http://127.0.0.1:4173";
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`${base}/catalog?q=GLOBAL-E2E`);
  await page.getByText("90 قطعة مطابقة", { exact: true }).waitFor({ timeout: 15000 });
  const parts = page.locator('main a[href^="/part/"]');
  assert.equal(await parts.count(), 24);
  await page.getByRole("button", { name: "الصفحة التالية", exact: true }).click();
  await page.getByText("صفحة 2 من 4", { exact: true }).waitFor();
  await page.getByLabel("السعر الأدنى (ر.ي)").fill("8600");
  await page.getByRole("button", { name: "تطبيق السعر", exact: true }).click();
  await page.getByText("5 قطعة مطابقة", { exact: true }).waitFor();
  assert.equal(await parts.count(), 5);
  assert.equal(new URL(page.url()).searchParams.has("page"), false);
  await page.getByLabel("ترتيب النتائج").selectOption("price_desc");
  await page.waitForURL("**/*sort=price_desc*");
  await page.waitForFunction(() =>
    document.querySelector('main a[href^="/part/"]')?.textContent.includes("090"),
  );
  console.log(
    "PASS server pagination, global price filter beyond sixty parts, and descending order",
  );
  // Refetch failure must show an error instead of being counted as an empty result.
  await page.route("**/rest/v1/rpc/search_catalog_page", (route) => route.abort("failed"));
  await page.goto(`${base}/catalog?q=GLOBAL-E2E&maxPrice=8500`);
  await page
    .getByRole("alert")
    .getByText(/تعذر تحميل نتائج البحث/)
    .waitFor({ timeout: 30000 });
  await page.unroute("**/rest/v1/rpc/search_catalog_page");
  await page.getByRole("button", { name: "إعادة المحاولة", exact: true }).click();
  await page.getByText("85 قطعة مطابقة", { exact: true }).waitFor();
  console.log("PASS catalog network failure and explicit retry recover real results");
} finally {
  await browser.close();
}
