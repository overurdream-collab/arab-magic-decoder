import { timingSafeEqual } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { Webhook } from "standardwebhooks";
import { z } from "zod";

const destinationSchema = z
  .string()
  .regex(/^\+?[1-9][0-9]{7,14}$/)
  .transform((value) => (value.startsWith("+") ? value : `+${value}`));
// Newer Auth hooks provide the intended destination in sms.phone, including
// phone changes. Legacy hook payloads provide only user.phone.
const hookSchema = z
  .object({
    user: z.object({ phone: z.string().nullish() }),
    sms: z.object({ otp: z.string().regex(/^[0-9]{6}$/), phone: z.string().nullish() }),
  })
  .transform((value) => ({ phone: value.sms.phone ?? value.user.phone, otp: value.sms.otp }))
  .pipe(z.object({ phone: destinationSchema, otp: z.string().regex(/^[0-9]{6}$/) }));
const envelopeSchema = z.object({
  phone: z.string().regex(/^\+[1-9][0-9]{7,14}$/),
  message: z.string().min(1).max(160),
});
const claimSchema = z.object({
  id: z.string().uuid(),
  claim_token: z.string().uuid(),
  expires_at: z.string(),
  ciphertext: z.string(),
});
const ackSchema = z.object({
  id: z.string().uuid(),
  claim_token: z.string().uuid(),
  status: z.enum(["submitted", "failed", "delivery_unknown"]),
  failure_code: z
    .enum([
      "permission_required",
      "sim_unavailable",
      "invalid_request",
      "dispatch_unknown",
      "expired",
      "decrypt_failed",
    ])
    .optional(),
});
export type GatewayStore = {
  enqueue: (eventId: string, ciphertext: string, expiresAt: string) => Promise<void>;
  claim: (deviceId: string) => Promise<unknown>;
  ack: (deviceId: string, ack: z.infer<typeof ackSchema>) => Promise<void>;
};
class HttpFailure extends Error {
  constructor(readonly status: number) {
    super("SMS gateway request rejected");
  }
}
function reply(status: number, body: unknown = {}) {
  return status === 204
    ? new Response(null, { status, headers: { "cache-control": "no-store" } })
    : Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
async function readBody(request: Request): Promise<string> {
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    throw new HttpFailure(415);
  const reader = request.body?.getReader();
  if (!reader) throw new HttpFailure(400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 16384) {
        await reader.cancel();
        throw new HttpFailure(413);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
export async function sealSms(
  payload: z.infer<typeof envelopeSchema>,
  key: Uint8Array,
  expiresAt: number,
) {
  return new EncryptJWT(envelopeSchema.parse(payload))
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .encrypt(key);
}
export async function openSms(ciphertext: string, key: Uint8Array) {
  const { payload } = await jwtDecrypt(ciphertext, key, {
    keyManagementAlgorithms: ["dir"],
    contentEncryptionAlgorithms: ["A256GCM"],
  });
  return envelopeSchema.parse(payload);
}
export function createGatewayHandlers(deps: {
  env: () => Record<string, string | undefined>;
  store: () => Promise<GatewayStore>;
}) {
  function config() {
    const env = deps.env();
    if (env["SMS_GATEWAY_ENABLED"] !== "true") throw new HttpFailure(503);
    const secret = env["SMS_GATEWAY_PAYLOAD_KEY"];
    const token = env["SMS_GATEWAY_DEVICE_TOKEN"];
    const deviceId = env["SMS_GATEWAY_DEVICE_ID"];
    const hookSecret = env["SUPABASE_SEND_SMS_HOOK_SECRET"];
    if (!secret || !token || token.length < 32 || !deviceId || !hookSecret)
      throw new HttpFailure(503);
    const key = Buffer.from(secret, "base64");
    if (key.length !== 32) throw new HttpFailure(503);
    return { key, token, deviceId, hookSecret: hookSecret.replace(/^v1,/, "") };
  }
  function authenticate(request: Request, cfg: ReturnType<typeof config>) {
    const supplied = Buffer.from(request.headers.get("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${cfg.token}`);
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected) ||
      request.headers.get("x-gateway-device") !== cfg.deviceId
    )
      throw new HttpFailure(401);
  }
  async function guarded(action: () => Promise<Response>) {
    try {
      return await action();
    } catch (error) {
      return reply(error instanceof HttpFailure ? error.status : 503, {
        error: "SMS service unavailable",
      });
    }
  }
  return {
    hook: (request: Request) =>
      guarded(async () => {
        const cfg = config();
        const raw = await readBody(request);
        let payload: unknown;
        const eventId = request.headers.get("webhook-id") ?? "";
        try {
          payload = new Webhook(cfg.hookSecret).verify(raw, {
            "webhook-id": eventId,
            "webhook-timestamp": request.headers.get("webhook-timestamp") ?? "",
            "webhook-signature": request.headers.get("webhook-signature") ?? "",
          });
        } catch {
          throw new HttpFailure(401);
        }
        const parsed = hookSchema.safeParse(payload);
        if (!parsed.success || eventId.length > 200) throw new HttpFailure(400);
        const expiresAt = Math.floor(Date.now() / 1000) + 120;
        const ciphertext = await sealSms(
          {
            phone: parsed.data.phone,
            message: `رمز التحقق في قِطَع: ${parsed.data.otp}. لا تشاركه مع أحد.`,
          },
          cfg.key,
          expiresAt,
        );
        await (
          await deps.store()
        ).enqueue(eventId, ciphertext, new Date(expiresAt * 1000).toISOString());
        return reply(200);
      }),
    poll: (request: Request) =>
      guarded(async () => {
        const cfg = config();
        authenticate(request, cfg);
        const value = await (await deps.store()).claim(cfg.deviceId);
        if (value === null) return reply(204);
        const claim = claimSchema.parse(value);
        try {
          const sms = await openSms(claim.ciphertext, cfg.key);
          if (Date.parse(claim.expires_at) <= Date.now()) throw new Error("expired");
          return reply(200, {
            id: claim.id,
            claim_token: claim.claim_token,
            expires_at: claim.expires_at,
            ...sms,
          });
        } catch {
          await (
            await deps.store()
          ).ack(cfg.deviceId, {
            id: claim.id,
            claim_token: claim.claim_token,
            status: "failed",
            failure_code: "decrypt_failed",
          });
          return reply(204);
        }
      }),
    ack: (request: Request) =>
      guarded(async () => {
        const cfg = config();
        authenticate(request, cfg);
        let value: unknown;
        try {
          value = JSON.parse(await readBody(request));
        } catch (error) {
          if (error instanceof HttpFailure) throw error;
          throw new HttpFailure(400);
        }
        const parsed = ackSchema.safeParse(value);
        if (!parsed.success) throw new HttpFailure(400);
        await (await deps.store()).ack(cfg.deviceId, parsed.data);
        return reply(200);
      }),
  };
}
async function store(): Promise<GatewayStore> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return {
    enqueue: async (eventId, ciphertext, expiresAt) => {
      const { error } = await supabaseAdmin.rpc("enqueue_gateway_sms", {
        _event_id: eventId,
        _ciphertext: ciphertext,
        _expires_at: expiresAt,
      });
      if (error) throw new Error("queue unavailable");
    },
    claim: async (deviceId) => {
      const { data, error } = await supabaseAdmin.rpc("claim_gateway_sms", {
        _device_id: deviceId,
      });
      if (error) throw new Error("queue unavailable");
      return data;
    },
    ack: async (deviceId, ack) => {
      const { error } = await supabaseAdmin.rpc("ack_gateway_sms", {
        _device_id: deviceId,
        _job_id: ack.id,
        _claim_token: ack.claim_token,
        _status: ack.status,
        ...(ack.failure_code ? { _failure_code: ack.failure_code } : {}),
      });
      if (error) throw new Error("ack unavailable");
    },
  };
}
export const gatewayHandlers = createGatewayHandlers({ env: () => process.env, store });
