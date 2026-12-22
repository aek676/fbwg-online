# FBWG Online

Browser extension that adds online co-op to
[Fireboy & Watergirl 1](https://html5.gamedistribution.com/a55c9cc9c21e4fc683c8c6857f3d0c75/).

The game runs on both computers and only positions travel, directly between the
two browsers. Your own character reacts at once, and you see your friend with
about 70 ms of delay on a normal home connection.

Unofficial fan project, not affiliated with the authors of the game. This
repository contains no game files: the tests download them into `.cache/`.

## Play

1. Run `bun install` and `mise run build` (see [Development](#development)).
2. Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**
   and select `dist/`. Both players need the extension.
3. Open the game and press Play. One player creates a room and the other joins
   with the code.

The player who creates the room is Fireboy. Both can use the arrows or A/W/D.

## Development

[mise](https://mise.jdx.dev) installs the tools and runs the tasks:

```sh
mise trust && mise install # installs Bun
bun install                # installs the dependencies
mise tasks                 # lists the tasks
```

- `mise run build` builds the extension into `dist/`.
- `mise run check` checks types, lint and format, all with Bun. `mise run fix` repairs what it can.
- `mise run match [ping] [jitter] [loss]` plays an automatic match between two simulated computers.
- `mise run try [ping] [jitter] [loss]` lets you play against yourself in two windows.

The last two need Linux, Chromium and some network tools, listed in `mise.match.toml`. On Fedora,
`mise run toolbox` installs them in a toolbox, and both tasks use it by themselves.
