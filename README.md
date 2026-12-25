# Physics Arcade

Classic games, each with a physics gimmick. [Play](https://jcarberry.github.io/physarcade/)

## Crane

A claw machine with a real wire, a claw that holds things only by contact and friction, and beanbag toys full of heavy
balls, with smiley faces that stretch as the bags deform.

- A / D or left / right: move the trolley
- S / W or down / up: pay out or reel in the wire
- Space or click: close or open the claw
- R: new round, M: mute, Esc: back to the index
- Phone: d-pad on the left, Grab on the right, or tap the game to work the claw
- Settings (always open above the game on an upright phone): round time, max score, and the physics of bags, beans, crane and world. Saved in the browser; rounds with changed
  settings do not touch your best score
- Combo: every delivery raises the score multiplier, up to x8. The bar drains faster the higher it is
- Drop toys down the chute on the left. Each one scores and adds time. Mind the swing.

## Squirt

A pump water gun against a dartboard that rides back and forth on a rail. The water is a real particle fluid: the jet arcs, snakes
when you sweep it, breaks into drops, splashes off the board and shoves it around. Ray traced in black and white, with slightly blue water.

- W A S D or arrows: aim. Hold Space or the mouse button: fire
- R: new round, M: mute, Esc: back to the index
- Phone: d-pad on the left, Fire on the right, or hold a finger on the picture to fire
- The closer to the bull, the more points and the faster the board soaks; its rim shows how far along it is. A soaked board drops,
  adds time, and the next one is smaller, faster and farther away
- Firing drains the pressure and the arc sags. Let go for a moment to pump it back up.

Run locally: open `index.html`. No build step, no dependencies, no server.

Tests: `node tools/test.mjs`. Adding a game: one new folder plus one entry in `GAMES` in `index.html`.
