# FBWG Online

Browser extension that adds online co-op to Fireboy & Watergirl 1 on
html5.gamedistribution.com. The game runs on both computers and only positions
travel, directly between them (WebRTC, via PeerJS).

- `extension/`: load it from `chrome://extensions` > Developer mode > Load unpacked.
  - `playback.js` hides network jitter, `sync.js` keeps both games equal,
    `room.js` is the panel and the connection, `amd-guard.js` stops wallet
    extensions from breaking the game.
- `./try.sh [ping] [jitter] [loss]`: play in two windows over a simulated network.
- `test/net.sh 25 5 0.5 node test/play.js [move] [objects] [rules]`: automatic
  match (delay is one way). Run it inside the `fbwg` toolbox.

Unofficial fan project, not affiliated with the authors of the game. This
repository contains no game files: tests download them into `.cache/`.
