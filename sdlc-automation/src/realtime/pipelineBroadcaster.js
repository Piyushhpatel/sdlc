import { WebSocketServer, WebSocket } from "ws";

const clients = new Set();

/**
 * Attach WebSocket server on the same HTTP server (path must match client).
 * @param {import("http").Server} server
 * @param {string} [path="/ws/pipeline"]
 */
export function attachPipelineWebSocket(server, path = "/ws/pipeline") {
  const wss = new WebSocketServer({ server, path });
  wss.on("connection", (socket) => {
    clients.add(socket);
    socket.on("close", () => clients.delete(socket));
    try {
      socket.send(
        JSON.stringify({
          v: 1,
          type: "connection:ready",
          ts: Date.now(),
          message: "Subscribed to pipeline activity on this server.",
        }),
      );
    } catch {
      /* ignore */
    }
  });
  return wss;
}

export function broadcastPipelineEvent(event) {
  const raw = JSON.stringify(event);
  for (const client of clients) {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(raw);
      } catch {
        /* ignore */
      }
    }
  }
}

export function pipelineSubscriberCount() {
  return clients.size;
}
