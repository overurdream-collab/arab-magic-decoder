import { chromium } from "playwright";
import assert from "node:assert/strict";
const base = process.env.BASE_URL ?? "http://127.0.0.1:4173";
if (!["127.0.0.1", "localhost"].includes(new URL(base).hostname))
  throw new Error("Phone OTP E2E requires a disposable local app");
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(`${base}/account`);
  await page.getByRole("button", { name: "الدخول برقم الهاتف", exact: true }).click();
  await page.getByLabel("رقم الهاتف مع رمز الدولة", { exact: true }).fill("+967777000099");
  await page.getByRole("button", { name: "إرسال رمز التحقق", exact: true }).click();
  await page.getByLabel("رمز التحقق", { exact: true }).waitFor({ timeout: 20000 });
  // This is a simulated receiver on a disposable queue, not an SMS send.
  const headers = {
    authorization: `Bearer ${process.env.SMS_GATEWAY_DEVICE_TOKEN}`,
    "x-gateway-device": process.env.SMS_GATEWAY_DEVICE_ID,
    "content-type": "application/json",
  };
  const claimed = await fetch(`${base}/api/gateway/poll`, { method: "POST", headers, body: "{}" });
  assert.equal(claimed.status, 200);
  const job = await claimed.json();
  assert.equal(job.phone, "+967777000099");
  const code = job.message.match(/\b[0-9]{6}\b/)?.[0];
  assert.ok(code, "Auth OTP reached the encrypted queue and simulated receiver");
  const noReplay = await fetch(`${base}/api/gateway/poll`, { method: "POST", headers, body: "{}" });
  assert.equal(noReplay.status, 204);
  const acknowledged = await fetch(`${base}/api/gateway/ack`, {
    method: "POST",
    headers,
    body: JSON.stringify({ id: job.id, claim_token: job.claim_token, status: "submitted" }),
  });
  assert.equal(acknowledged.status, 200);
  await page.getByLabel("رمز التحقق", { exact: true }).fill(code);
  await page.getByRole("button", { name: "تأكيد رمز التحقق", exact: true }).click();
  await page
    .getByRole("heading", { name: "الملف الشخصي", exact: true })
    .waitFor({ timeout: 15000 });
  console.log(
    "PASS real local Supabase Phone Auth -> signed hook -> encrypted queue -> simulated device -> authenticated profile",
  );
  console.log(
    "No real SMS was sent; physical gateway and carrier receipt remain a separate acceptance test.",
  );
} finally {
  await browser.close();
}
