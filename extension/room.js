// Room panel and peer-to-peer connection.
(() => {
  const PREFIX = "fbwg-online-";
  const LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
  const SILENCE_MS = 6000; // no packets for this long means disconnected

  let peer, conn, sync, code, lastPacket, ping;
  let $;

  const newCode = () =>
    Array.from(crypto.getRandomValues(new Uint8Array(5)), (n) => LETTERS[n % LETTERS.length]).join("");
  const server = () => JSON.parse(localStorage.getItem("fbwg-server") ?? "{}"); // for tests
  const status = (text) => ($("status").textContent = text);
  const send = (message) => conn?.open && conn.send(message);

  function start(isHost, roomCode) {
    const game = window.Phaser?.GAMES?.find(Boolean);
    if (!game?.progress) return status("Espera a que cargue el juego");
    code = roomCode;
    $("setup").hidden = true;
    status("Conectando…");
    sync = new FBWG.Sync(game, isHost, send);
    FBWG.sync = sync;
    peer = isHost ? new Peer(PREFIX + code, server()) : new Peer(server());
    FBWG.peer = peer;
    peer.on("open", () => (isHost ? waiting() : join()));
    peer.on("connection", (c) => {
      if (isHost && !conn?.open) use(c);
      else c.close();
    });
    peer.on("disconnected", () => setTimeout(() => peer.destroyed || peer.reconnect(), 2000));
    peer.on("error", ({ type }) => {
      if (type === "peer-unavailable") {
        status(`No existe la sala ${code}. Reintentando…`);
        setTimeout(join, 3000);
      } else if (!conn?.open) status(`Error de conexión: ${type}`);
    });
    setInterval(heartbeat, 1000);
  }

  const waiting = () => status(`Sala ${code} · esperando a tu amigo`);

  function join() {
    // Unordered: a lost packet must not hold back the newer ones.
    use(peer.connect(PREFIX + code, { reliable: false, serialization: "json" }));
  }

  function use(c) {
    conn = c;
    c.on("open", () => {
      lastPacket = performance.now();
      status(`Sala ${code} · conectado`);
      sync.connected();
    });
    c.on("data", (m) => {
      lastPacket = performance.now();
      if (m.k === "ping") send({ k: "pong", t: m.t });
      else if (m.k === "pong") ping = Math.round(performance.now() - m.t);
      else sync.receive(m);
    });
    c.on("close", () => c === conn && lost());
  }

  function lost() {
    conn = null;
    sync.disconnected();
    if (sync.isHost) return waiting();
    status("Conexión perdida. Reconectando…");
    setTimeout(join, 1000);
  }

  function heartbeat() {
    if (!conn?.open) return;
    if (performance.now() - lastPacket > SILENCE_MS) return conn.close();
    send({ k: "ping", t: performance.now() });
    if (ping !== undefined) status(`Sala ${code} · ${ping} ms`);
  }

  function panel() {
    const root = document.createElement("div");
    root.id = "fbwg-online";
    root.style.cssText = "position:fixed;top:8px;left:8px;z-index:2000";
    const shadow = root.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        div { font: 14px sans-serif; color: #fff }
        #box { background: #000b; border-radius: 8px; padding: 8px 10px }
        #setup { display: flex; gap: 6px; margin-top: 6px }
        [hidden] { display: none !important }
        button, input { font: inherit; padding: 4px 8px; border: 0; border-radius: 4px }
        button { background: #e8a33d; cursor: pointer }
        input { width: 70px; text-transform: uppercase }
      </style>
      <div id="box">
        <div id="status">Jugar online</div>
        <div id="setup">
          <button id="create">Crear sala</button>
          <input id="code" placeholder="Código" maxlength="5">
          <button id="join">Unirse</button>
        </div>
      </div>`;
    $ = (id) => shadow.getElementById(id);
    // The game captures A, W and D on the window; keep them for the input.
    for (const type of ["keydown", "keyup", "keypress"])
      root.addEventListener(type, (e) => e.stopPropagation());
    $("create").onclick = () => start(true, newCode());
    $("join").onclick = () => {
      const value = $("code").value.trim().toUpperCase();
      if (value.length === 5) start(false, value);
      else status("El código tiene 5 letras");
    };
    document.body.append(root);
  }

  addEventListener("DOMContentLoaded", panel);
})();
