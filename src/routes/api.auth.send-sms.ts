import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/auth/send-sms")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { gatewayHandlers } = await import("@/server/sms-gateway.server");
        return gatewayHandlers.hook(request);
      },
    },
  },
});
