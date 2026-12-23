import { Webhook } from "standardwebhooks";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const base = process.env.BASE_URL ?? "http://127.0.0.1:4173";
if (!["127.0.0.1", "localhost"].includes(new URL(base).hostname))
  throw new Error("Phone OTP E2E requires a disposable local app");
const browser = await chromium.launch({ headless: true });
try {
  const headers = {
    authorization: `Bearer ${process.env.SMS_GATEWAY_DEVICE_TOKEN}`,
    "x-gateway-device": process.env.SMS_GATEWAY_DEVICE_ID,
    "content-type": "application/json",
  };
  // Confirm the signed HTTP route and service-only queue independently of GoTrue transport.
  const probeId = `probe-${Date.now()}`;
  const timestamp = new Date();
  const probeBody = JSON.stringify({ user: { phone: "967777000098" }, sms: { otp: "123456" } });
  const signature = new Webhook(process.env.SUPABASE_SEND_SMS_HOOK_SECRET.replace(/^v1,/, "")).sign(
    probeId,
    timestamp,
    probeBody,
  );
  const probe = await fetch(`${base}/api/auth/send-sms`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "host.docker.internal:4173",
      "webhook-id": probeId,
      "webhook-timestamp": String(Math.floor(timestamp.getTime() / 1000)),
      "webhook-signature": signature,
    },
    body: probeBody,
  });
  assert.equal(probe.status, 200, "signed HTTP hook must reach the service-only queue");
  const probeClaim = await fetch(`${base}/api/gateway/poll`, {
    method: "POST",
    headers,
    body: "{}",
  });
  assert.equal(probeClaim.status, 200);
  const probeJob = await probeClaim.json();
  const probeAck = await fetch(`${base}/api/gateway/ack`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      id: probeJob.id,
      claim_token: probeJob.claim_token,
      status: "submitted",
    }),
  });
  assert.equal(probeAck.status, 200);
  console.log("PASS signed HTTP hook, service queue and simulated device acknowledgement");
  const page = await browser.newPage();
  // CLI 3.1 disables Phone without a commercial provider. These two requests go
  // to the SAME native Auth image + disposable DB/JWT config with Phone + Hook
  // enabled explicitly by ci-phone-auth.py. Other application traffic is unchanged.
  for (const endpoint of ["otp", "verify"]) {
    await page.route(`**/auth/v1/${endpoint}*`, async (route) => {
      const url = new URL(route.request().url());
      url.hostname = "127.0.0.1";
      url.port = "54330";
      url.pathname = `/${endpoint}`;
      const response = await route.fetch({ url: url.toString() });
      await route.fulfill({ response });
    });
  }
  await page.goto(`${base}/account`);
  await page.getByRole("button", { name: "الدخول برقم الهاتف", exact: true }).click();
  await page.getByLabel("رقم الهاتف مع رمز الدولة", { exact: true }).fill("+967777000099");
  const authResponsePromise = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/auth/v1/otp",
  );
  await page.getByRole("button", { name: "إرسال رمز التحقق", exact: true }).click();
  const authResponse = await authResponsePromise;
  if (!authResponse.ok()) {
    const failure = await authResponse.json();
    // Report only known native Auth error classes, never arbitrary response content.
    const detail = String(failure.msg ?? failure.message ?? "");
    const stage =
      [
        "Database error saving new user",
        "Database error finding user",
        "Hook requires authorization token",
        "Invalid payload sent to hook",
        "Service currently unavailable due to hook",
        "Error generating signatures",
        "Error unmarshaling JSON output",
        "Unexpected status code returned from hook",
      ].find((value) => detail.includes(value)) ?? "unclassified native Auth error";
    throw new Error(
      `Local Auth SMS request failed: HTTP ${authResponse.status()}, code ${failure.error_code ?? failure.code ?? "unknown"}, stage ${stage}`,
    );
  }
  await page.getByLabel("رمز التحقق", { exact: true }).waitFor({ timeout: 20000 });
  // This is a simulated receiver on a disposable queue, not an SMS send.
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
