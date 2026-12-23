import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/api/gateway/poll")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { gatewayHandlers } = await import("@/server/sms-gateway.server");
        return gatewayHandlers.poll(request);
      },
    },
  },
});
