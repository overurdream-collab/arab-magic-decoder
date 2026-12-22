import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Webhook } from "standardwebhooks";
import {
  createGatewayHandlers,
  openSms,
  sealSms,
  type GatewayStore,
} from "../src/server/sms-gateway.server.ts";
const key = randomBytes(32);
const hookSecret = "whsec_" + randomBytes(32).toString("base64");
const token = "synthetic-device-token-01234567890123456789";
const env = {
  SMS_GATEWAY_ENABLED: "true",
  SMS_GATEWAY_PAYLOAD_KEY: key.toString("base64"),
  SMS_GATEWAY_DEVICE_TOKEN: token,
  SMS_GATEWAY_DEVICE_ID: "test-device",
  SUPABASE_SEND_SMS_HOOK_SECRET: "v1," + hookSecret,
};
function request(path: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request("https://test.invalid" + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}
test("signed Auth hook enqueues an encrypted transient envelope, never generates an OTP", async () => {
  let stored: string | undefined;
  let queued = 0;
  const store: GatewayStore = {
    enqueue: async (_id, ciphertext) => {
      stored = ciphertext;
      queued++;
    },
    claim: async () => null,
    ack: async () => {},
  };
  const handlers = createGatewayHandlers({ env: () => env, store: async () => store });
  const body = { user: { phone: "967777123456" }, sms: { otp: "123456" } };
  const raw = JSON.stringify(body);
  const now = new Date();
  const result = await handlers.hook(
    request("/api/auth/send-sms", body, {
      "webhook-id": "test-event",
      "webhook-timestamp": String(Math.floor(now.getTime() / 1000)),
      "webhook-signature": new Webhook(hookSecret).sign("test-event", now, raw),
    }),
  );
  assert.equal(result.status, 200);
  assert.equal(queued, 1);
  assert.equal(stored!.split(".").length, 5);
  const message = await openSms(stored!, key);
  assert.equal(message.phone, "+967777123456");
  assert.ok(message.message.includes(body.sms.otp));
  assert.deepEqual(await result.json(), {});
  assert.equal((await handlers.hook(request("/api/auth/send-sms", body))).status, 401);
  assert.equal(queued, 1);
});
test("honors the Auth hook destination when adding or changing a phone", async () => {
  let stored;
  const store: GatewayStore = {
    enqueue: async (_id, value) => {
      stored = value;
    },
    claim: async () => null,
    ack: async () => {},
  };
  const handlers = createGatewayHandlers({ env: () => env, store: async () => store });
  const body = { user: { phone: "" }, sms: { phone: "967777123457", otp: "123456" } };
  const now = new Date();
  const result = await handlers.hook(
    request("/api/auth/send-sms", body, {
      "webhook-id": "phone-target-event",
      "webhook-timestamp": String(Math.floor(now.getTime() / 1000)),
      "webhook-signature": new Webhook(hookSecret).sign(
        "phone-target-event",
        now,
        JSON.stringify(body),
      ),
    }),
  );
  assert.equal(result.status, 200);
  assert.equal((await openSms(stored!, key)).phone, "+967777123457");
});

test("device authorization and encrypted-envelope expiry fail closed without disclosing content", async () => {
  let claims = 0;
  let failures = 0;
  const expired = await sealSms(
    { phone: "+967777123456", message: "synthetic test" },
    key,
    Math.floor(Date.now() / 1000) - 1,
  );
  const store: GatewayStore = {
    enqueue: async () => {},
    claim: async () => {
      claims++;
      return {
        id: "95000000-0000-4000-8000-000000000001",
        claim_token: "95000000-0000-4000-8000-000000000002",
        expires_at: new Date(Date.now() - 1000).toISOString(),
        ciphertext: expired,
      };
    },
    ack: async (_id, ack) => {
      assert.equal(ack.status, "failed");
      failures++;
    },
  };
  const handlers = createGatewayHandlers({ env: () => env, store: async () => store });
  assert.equal((await handlers.poll(request("/api/gateway/poll", {}))).status, 401);
  assert.equal(claims, 0);
  const response = await handlers.poll(
    request(
      "/api/gateway/poll",
      {},
      { authorization: `Bearer ${token}`, "x-gateway-device": "test-device" },
    ),
  );
  assert.equal(response.status, 204);
  assert.equal(failures, 1);
  assert.equal(response.headers.get("cache-control"), "no-store");
});
test("gateway remains disabled until explicit runtime configuration and rejects oversized bodies", async () => {
  const store: GatewayStore = {
    enqueue: async () => {
      throw new Error("should not run");
    },
    claim: async () => null,
    ack: async () => {},
  };
  assert.equal(
    (
      await createGatewayHandlers({ env: () => ({}), store: async () => store }).hook(
        request("/api/auth/send-sms", {}),
      )
    ).status,
    503,
  );
  const response = await createGatewayHandlers({ env: () => env, store: async () => store }).hook(
    request("/api/auth/send-sms", { padding: "x".repeat(20000) }),
  );
  assert.equal(response.status, 413);
});
