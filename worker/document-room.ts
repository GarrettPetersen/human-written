import { DurableObject } from "cloudflare:workers";
import type { AppEnv } from "./types";

export class DocumentRoom extends DurableObject<AppEnv> {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade.", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  async broadcastRevision(revision: number, authorName: string): Promise<void> {
    const message = JSON.stringify({ type: "revision", revision, authorName });
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(message);
      } catch (error) {
        console.error("Document room socket send failed", error);
        try {
          socket.close(1011, "Revision notification failed");
        } catch (closeError) {
          console.error("Document room socket close failed", closeError);
        }
      }
    }
  }

  webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    if (message === "ping") socket.send("pong");
  }
}
