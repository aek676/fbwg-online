// A tiny Nostr relay for the tests: it forwards events and stores nothing.
import fs from "node:fs";
import path from "node:path";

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

/** Listens on wss with a self-signed certificate, kept in `dir`. */
export function startRelay(dir: string, port: number) {
  const [key, cert] = [path.join(dir, "relay-key.pem"), path.join(dir, "relay-cert.pem")];
  const options = "req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=test".split(" ");
  Bun.spawnSync(["openssl", ...options, "-keyout", key, "-out", cert]);
  const clients = new Map<Bun.ServerWebSocket, Map<string, Filter>>();

  return Bun.serve({
    port,
    tls: { key: fs.readFileSync(key), cert: fs.readFileSync(cert) },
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
