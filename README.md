# FBWG Online

Browser extension that adds online co-op to the Fireboy & Watergirl saga:

1. [The Forest Temple](https://html5.gamedistribution.com/a55c9cc9c21e4fc683c8c6857f3d0c75/)
2. [The Light Temple](https://html5.gamedistribution.com/383ad09b92c7446b9113cccc29630517/)
3. [The Ice Temple](https://html5.gamedistribution.com/f3a6e1ac0a77412289cbac47658b2b68/)
4. [The Crystal Temple](https://html5.gamedistribution.com/3790681b69584409b7f681a8e400102d/)
5. [Elements](https://html5.gamedistribution.com/03f124074b0049f89fdace0cacf8ead5/)
6. [Fairy Tales](https://html5.gamedistribution.com/56da8a54fe204845b34ccff750d4a60b/)
7. [And Friends](https://html5.gamedistribution.com/d4a3629101574bc39bd8f9d1888ca58e/)

Each game runs on both computers and only positions travel, directly between the
two browsers. Your own character reacts at once, and you see your friend with
about 70 ms of delay on a normal home connection.

The two browsers find each other with [Trystero](https://github.com/dmotz/trystero), through public
relays that only see encrypted messages.

Unofficial fan project, not affiliated with the authors of the games. This
repository contains no game files: the tests download them into `apps/extension/.cache/`. Only the
website shows a few pictures and a short video of the extension inside a game.

## Play

1. Download [the latest `.zip`](https://github.com/aek676/fbwg-online/releases/latest/download/fbwg-online.zip)
   and unzip it. To check that GitHub built it from this repository, run
   `gh attestation verify fbwg-online.zip --repo aek676/fbwg-online`.
2. Install it. Each player can use a different browser. If the versions are too different to play
   together, the panel says who has to update.
   - **Chrome, Edge, Brave…**: open `chrome://extensions`, turn on Developer mode, choose **Load
     unpacked** and select the unzipped folder.
   - **Firefox** (140 or later): open `about:debugging#/runtime/this-firefox`, choose **Load
     Temporary Add-on** and select the `manifest.json` of the unzipped folder. Firefox forgets it when
     it closes. If the version has an `.xpi`, open that file with Firefox instead: it stays.
3. Open the same game and press Play. One player creates a room and the other joins
   with the code.

The player who creates the room is Fireboy. Both can use the arrows or A/W/D.

In _Fairy Tales_ both can drag the fairies: each one follows the last player who grabbed it. In
_And Friends_ both can move the friends with G, J and Y, and choose one with the space bar: each one
obeys a single player at a time. Online there is no reviving: after a death, the level starts again.

## Development

[mise](https://mise.jdx.dev) installs the tools and runs the tasks:

```sh
mise trust && mise install # installs Bun
bun install                # installs the dependencies
mise tasks                 # lists the tasks
```

The repository has a folder for each application: `apps/extension` is the browser extension and
`apps/web` is its website, made with [Astro](https://astro.build).

- `mise run build` builds the extension into `apps/extension/dist/`, ready for **Load unpacked**.
- `mise run web` starts the website for development, and `mise run web:build` builds it into
  `apps/web/dist/`.
- `mise run check` checks types, lint, format and unit tests, all with Bun. `mise run fix` repairs what it can.
- `mise run match [ping] [jitter] [loss] [game]` plays an automatic match between two simulated
  computers. Games go by their number in the saga.
- `mise run levels <game> [forest_01...]` plays something in every level of a game, or only in those,
  and compares both computers. A whole game takes about 15 minutes.
- `mise run connect` tests the connection alone, without the game.
- `mise run try [ping] [jitter] [loss] [game]` lets you play against yourself in two windows.

These four use Chromium. `BROWSERS=firefox` before the command changes it, and
`BROWSERS=firefox,chromium` gives each computer its own.

Only those four need anything else: Linux and [Podman](https://podman.io). If you don't have it,
`mise bootstrap packages apply` installs it on Fedora, Debian and Ubuntu. Each simulated computer is
a container, built the first time from `apps/extension/test/match/Containerfile`. `try` shows its windows on your
Wayland session.

Players with different versions can play together if they share the number `PROTOCOL` of
`apps/extension/src/net/protocol.ts`, which has to increase with every change that breaks that.

Every merge into `main` that changes the extension publishes a new version by itself: `feat` commits
raise the minor number and the rest raise the patch number. Only commits that touch `apps/extension/`
count. If the repository has the secrets `WEB_EXT_API_KEY` and `WEB_EXT_API_SECRET`, from
<https://addons.mozilla.org/developers/addon/api/key/>, Mozilla signs it for Firefox too.
