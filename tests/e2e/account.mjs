import { chromium } from "playwright";
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
const base = process.env.BASE_URL ?? "http://127.0.0.1:4173";
const api = process.env.LOCAL_SUPABASE_URL;
if (
  !api ||
  !["127.0.0.1", "localhost"].includes(new URL(api).hostname) ||
  !["127.0.0.1", "localhost"].includes(new URL(base).hostname)
)
  throw new Error("Account E2E requires disposable local Auth");
const admin = createClient(api, process.env.LOCAL_SUPABASE_SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const email = "account.e2e@qitaa.test";
const password = "Qitaa-Account-Recovered-2026!";
const { data: created, error: createError } = await admin.auth.admin.createUser({
  email,
  password: "Qitaa-Account-Initial-2026!",
  email_confirm: true,
});
if (createError) throw createError;
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${base}/account`);
  await page.getByRole("button", { name: "نسيت كلمة المرور؟" }).click();
  await page.getByLabel("البريد الإلكتروني", { exact: true }).fill(email);
  let recoveryRequested = false;
  await page.route("**/auth/v1/recover*", async (route) => {
    assert.equal(route.request().postDataJSON().email, email);
    assert.equal(
      new URL(route.request().url()).searchParams.get("redirect_to"),
      `${base}/account?recovery=1`,
    );
    recoveryRequested = true;
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await page.getByRole("button", { name: "إرسال رابط الاستعادة" }).click();
  await page
    .getByRole("status")
    .getByText(/إذا كان البريد مسجلاً/)
    .waitFor();
  assert.equal(recoveryRequested, true);
  console.log("PASS recovery request sends the expected email and callback (delivery stubbed)");
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: `${base}/account?recovery=1` },
  });
  if (linkError) throw linkError;
  await page.goto(link.properties.action_link);
  await page.getByRole("heading", { name: "اختيار كلمة مرور جديدة" }).waitFor({ timeout: 15000 });
  await page.getByLabel("كلمة المرور الجديدة", { exact: true }).fill(password);
  await page.getByLabel("تأكيد كلمة المرور الجديدة", { exact: true }).fill("not-matching-password");
  await page.getByRole("button", { name: "حفظ كلمة المرور الجديدة" }).click();
  await page.getByText("كلمتا المرور غير متطابقتين.").waitFor();
  await page.getByLabel("تأكيد كلمة المرور الجديدة", { exact: true }).fill(password);
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "حفظ كلمة المرور الجديدة" }).click();
  await page.waitForURL(`${base}/account`);
  await page.getByLabel("الاسم الكامل", { exact: true }).fill("عميل الحساب التجريبي");
  await page.getByLabel("رقم التواصل", { exact: true }).fill("777123456");
  await page.getByLabel("المدينة", { exact: true }).fill("تعز");
  await page.getByRole("button", { name: "حفظ بيانات الحساب" }).click();
  await page.getByText("تم حفظ بيانات الحساب.").waitFor();
  await page.reload();
  await page.getByLabel("الاسم الكامل", { exact: true }).waitFor();
  assert.equal(
    await page.getByLabel("الاسم الكامل", { exact: true }).inputValue(),
    "عميل الحساب التجريبي",
  );
  await page.getByRole("button", { name: "تسجيل الخروج", exact: true }).click();
  await page.getByLabel("البريد الإلكتروني", { exact: true }).fill(email);
  await page.getByLabel("كلمة المرور", { exact: true }).fill(password);
  await page.getByRole("button", { name: "دخول", exact: true }).click();
  await page.getByRole("heading", { name: "الملف الشخصي" }).waitFor({ timeout: 15000 });
  assert.equal(await page.getByLabel("المدينة", { exact: true }).inputValue(), "تعز");
  console.log(
    "PASS real local recovery token updates password; fresh login and private profile persist",
  );
  const anon = createClient(api, process.env.LOCAL_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });
  // Use a different authenticated synthetic user for the RLS assertion, never service-role reads.
  const outsiderEmail = "outsider.e2e@qitaa.test";
  const { data: login, error: loginError } = await anon.auth.signInWithPassword({
    email: outsiderEmail,
    password: "Qitaa-E2E-Outsider-2026!",
  });
  if (loginError) throw loginError;
  const isolated = createClient(api, process.env.LOCAL_SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${login.session.access_token}` } },
    auth: { persistSession: false },
  });
  const { data: otherProfiles, error: readError } = await isolated
    .from("profiles")
    .select("id")
    .eq("id", created.user.id);
  if (readError) throw readError;
  assert.equal(otherProfiles.length, 0);
  console.log("PASS another authenticated customer cannot read the profile");
} finally {
  await browser.close();
  await admin.auth.admin.deleteUser(created.user.id);
}
