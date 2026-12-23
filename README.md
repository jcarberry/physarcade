# Physics Arcade

Classic games, each with a physics gimmick. [Play](https://jcarberry.github.io/physarcade/)

## Crane

A claw machine with a real wire, a claw that holds things only by contact and friction, and beanbag toys full of heavy
balls, with smiley faces that stretch as the bags deform.

- A / D or left / right: move the trolley
- S / W or down / up: pay out or reel in the wire
- Space or click: close or open the claw
- R: new round, M: mute, Esc: back to the index
- Phone: round analog stick on the left (push gently to crawl), Grab on the right, or tap the game to work the claw
- Settings: round time, max score, and the physics of bags, beans, crane and world. Saved in the browser; rounds with changed
  settings do not touch your best score
- Combo: every delivery raises the score multiplier, up to x8. The bar drains faster the higher it is
- Drop toys down the chute on the left. Each one scores and adds time. Mind the swing.

Run locally: open `index.html`. No build step, no dependencies, no server.

Tests: `node tools/test.mjs`. Adding a game: one new folder plus one entry in `GAMES` in `index.html`.
