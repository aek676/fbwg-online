// A tiny Nostr relay for the tests: it forwards events and stores nothing.
interface Filter {
  kinds: number[];
  "#x": string[];
}
interface Event {
  id: string;
  kind: number;
  tags: string[][];
}
type Request = ["REQ", string, Filter] | ["CLOSE", string] | ["EVENT", Event];

/** Listens on wss, on any free port. */
export function startRelay(tls: { key: string; cert: string }) {
  const clients = new Map<Bun.ServerWebSocket, Map<string, Filter>>();

  return Bun.serve({
    port: 0,
    tls,
    fetch: (request, server) =>
      server.upgrade(request) ? undefined : new Response("Not found", { status: 404 }),
    websocket: {
      open(socket) {
        clients.set(socket, new Map());
      },
      close(socket) {
        clients.delete(socket);
      },
      message(socket, text) {
        const request: Request = JSON.parse(String(text));
        if (request[0] === "REQ") {
          clients.get(socket)?.set(request[1], request[2]);
          socket.send(JSON.stringify(["EOSE", request[1]]));
        } else if (request[0] === "CLOSE") {
          clients.get(socket)?.delete(request[1]);
        } else {
          const event = request[1];
          socket.send(JSON.stringify(["OK", event.id, true, ""]));
          const topic = event.tags.find(([name]) => name === "x")?.[1] ?? "";
          for (const [client, subscriptions] of clients)
            for (const [id, filter] of subscriptions)
              if (filter.kinds.includes(event.kind) && filter["#x"].includes(topic))
                client.send(JSON.stringify(["EVENT", id, event]));
        }
      },
    },
  });
}
