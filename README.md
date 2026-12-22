# FBWG Online

Browser extension that adds online co-op to
[Fireboy & Watergirl 1](https://html5.gamedistribution.com/a55c9cc9c21e4fc683c8c6857f3d0c75/).

The game runs on both computers and only positions travel, directly between the
two browsers. Your own character reacts at once, and you see your friend with
about 70 ms of delay on a normal home connection.

The two browsers find each other with [Trystero](https://github.com/dmotz/trystero), through public
relays that only see encrypted messages.

Unofficial fan project, not affiliated with the authors of the game. This
repository contains no game files: the tests download them into `.cache/`.

## Play

1. Download the `.zip` of the [latest version](https://github.com/aek676/fbwg-online/releases/latest)
   and unzip it.
2. Open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select the
   unzipped folder. Both players need the same version.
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

- `mise run build` builds the extension into `dist/`, ready for **Load unpacked**.
- `mise run check` checks types, lint, format and unit tests, all with Bun. `mise run fix` repairs what it can.
- `mise run match [ping] [jitter] [loss]` plays an automatic match between two simulated computers.
- `mise run connect` tests the connection alone, without the game.
- `mise run try [ping] [jitter] [loss]` lets you play against yourself in two windows.

Only the last three need anything else: Linux, Chromium and some network tools. They are system
packages, so `mise install` leaves them out and `mise.match.toml` lists them. To install them:

- On Fedora Atomic, which comes with `toolbox`: `mise run toolbox` puts them in a container, without
  touching the system. The tasks then use it by themselves.
- On other Fedora systems: `mise -E match bootstrap packages apply`.

Every merge into `main` publishes a new version by itself: `feat` commits raise the minor number and
the rest raise the patch number.
