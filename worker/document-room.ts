import { DurableObject } from "cloudflare:workers";
import type { AppEnv } from "./types";

type RoomEvent = { type: "revision"; revision: number; authorName: string }
  | { type: "feedback" }
  | { type: "reviewing"; revision: number; updatedAt: string };

export class DocumentRoom extends DurableObject<AppEnv> {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade.", { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    const userId = new URL(request.url).searchParams.get("reviewUser");
    this.ctx.acceptWebSocket(server, userId ? [`review:${userId}`] : []);
    return new Response(null, { status: 101, webSocket: client });
  }

  async broadcastRevision(revision: number, authorName: string): Promise<void> {
    this.broadcast({ type: "revision", revision, authorName });
  }

  async broadcastFeedback(userId: string, reviewingRevision?: number): Promise<void> {
    this.broadcast(reviewingRevision === undefined ? { type: "feedback" } :
      { type: "reviewing", revision: reviewingRevision, updatedAt: new Date().toISOString() }, `review:${userId}`);
  }

  private broadcast(event: RoomEvent, tag?: string): void {
    const message = JSON.stringify(event);
    for (const socket of this.ctx.getWebSockets(tag)) {
      try {
        socket.send(message);
      } catch (error) {
        console.error("Document room socket send failed", error);
        try {
          socket.close(1011, "Document notification failed");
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
