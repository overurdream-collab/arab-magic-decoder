import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/gateway/ack")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { gatewayHandlers } = await import("@/server/sms-gateway.server");
        return gatewayHandlers.ack(request);
      },
    },
  },
});
