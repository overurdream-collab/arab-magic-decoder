import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
const output = resolve(process.argv[2] ?? ".env.sms-gateway.local");
const deviceId = process.argv[3] ?? "qitaa-note10";
if (!/^[A-Za-z0-9_-]{1,100}$/.test(deviceId)) throw new Error("Invalid device identifier");
const text = [
  "# Server/device setup only. Never copy into VITE_ variables or commit this file.",
  "SMS_GATEWAY_ENABLED=false",
  `SMS_GATEWAY_DEVICE_ID=${deviceId}`,
  `SMS_GATEWAY_DEVICE_TOKEN=${randomBytes(32).toString("base64url")}`,
  `SMS_GATEWAY_PAYLOAD_KEY=${randomBytes(32).toString("base64")}`,
  "# Obtain SUPABASE_SEND_SMS_HOOK_SECRET from the intended Auth configuration.",
  "",
].join("\n");
writeFileSync(output, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
console.log(`Created private configuration file: ${output}`);
console.log(
  "Activation remains off. Configure Auth hook, service credentials and the physical device before enabling.",
);
