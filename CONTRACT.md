# Physics Arcade - build contract

Classic arcade games, each with a physics gimmick. Game 1: **Crane** (claw machine with a real wire, a claw that holds
things only by contact and friction, and beanbag toys with heavy balls inside and smiley faces that stretch).

## Ground rules
- Zero dependencies, no build step. Must run by double-clicking an html file (`file://`), so **no ES modules** in game code:
  classic `<script src>` files, each an IIFE that attaches to `globalThis.PA = globalThis.PA || {}`.
  End each with `if (typeof module !== 'undefined') module.exports = PA;` so node tests can `require` it.
  Node tools/tests are `.cjs` or `.mjs`. No DOM access at load time in `physics.js` / `sim.js`.
- Units: logical pixels, seconds. x right, **y down**. Logical screen is **320 x 240**. Gravity ~ 500 px/s^2 (tunable).
- Edit only the files you own. Need a change elsewhere? Say so in your report, do not work around it.
- Each test process must finish in under 60 s. Run independent test files at the same time.
- Style: compact, readable, tunables in a block at the top, brief comments that explain why. Match https://github.com/jcarberry/lockpick-pro.

## Look (from lockpick-pro/index.html - read it)
Pure black background. Shapes drawn on a coarse buffer, alpha-thresholded to 1-bit edges, scaled up with no smoothing.
White line art, #8a8a8a dim, #4a4a4a lines, red #f00 for trouble, green #3f3 for gain, gold #ffc800 for coins.
Text is crisp monospace (ui-monospace, "Cascadia Mono", Consolas) drawn over the scaled image, sentence case, `[ Button ]` style.
Toys are the colour in the scene: flat bright fills, no gradients.

## Controls
A/D or left/right: trolley. S/down: pay out wire. W/up: reel in. Space or left click: toggle claw open/closed.
R: new round. M: mute. Esc: back to arcade menu. Touch buttons on coarse pointers. Control is manual at all times, so swing is
the player's problem: that is the gimmick.
Touch: buttons under the thumbs (html class `touch`), and a tap on the canvas toggles the claw.
Faces: `:)` at rest, `:o` while held, `:D` for about 2 s after being let go.

## Sim interface: `PA.CraneSim.create({seed, toys}) -> sim`   (crane/sim.js)
Deterministic for a given seed + inputs. Fixed internal timestep with an accumulator.
```
sim.step(dt, input)      input = {left,right,up,down: bool, closed: bool}   closed = wanted claw state
sim.bounds               {left, right, floor, railY, chuteLeft, chuteRight, chuteTop}
                         chute is an opening at the LEFT; a low divider wall stands at chuteRight, its top at chuteTop.
                         Toys that fall down the chute drop below floor and are delivered.
sim.trolley              {x, y, vx}
sim.wire                 [{x,y}, ...] trolley -> claw hub (array length constant)
sim.wireLength           paid-out wire length, px
sim.tension              0 = slack, 1 = hanging bare claw at rest, >1 = loaded
sim.claw                 {x, y, vx, vy, angle, open: 0..1, squeeze: 0..1, prongs: [left, right]}
                         prong = [{x,y}, ...] polyline from hinge to tip; angle 0 = hanging straight
sim.toys                 [{id, kind, color, skin:[{x,y}..], restSkin:[{x,y}..], lumps:[{x,y,r,m}..], x, y, angle, mass, held, squash}]
                         skin: closed loop, constant count and order. restSkin: same indices, undeformed, centred on 0,0,
                         upright (up is -y). angle: best-fit rotation from rest to now. held: bool, touched by prongs and off
                         the floor. squash: 0 = rest shape .. 1 = extreme deformation.
sim.spawnToy(kind?)      drops one in from the top, right of the chute. Returns the toy.
sim.drainEvents()        [{type, x, y, power 0..1, toy?}] since last call. Types: 'thud' (toy hit something), 'clink' (claw hit
                         something), 'grab' (toy becomes held), 'slip' (held toy lost before delivery), 'delivered', 'motor'.
PA.CraneSim.KINDS        {name: {color, r, lumps:[{r,m}], value}}   at least 5 kinds, from small/light to big/heavy
```
## Renderer: `PA.CraneRender.create(canvas) -> r`   (crane/render.js)
`r.draw(sim, view)`, `r.resize()`, `r.toClient(x,y)` -> css px. `view = {t, dt, score, best, time, state:'ready'|'play'|'over', message, shake}`.
Draws the whole scene incl. HUD text. Must not mutate sim.
`create(canvas, {hud: false})` leaves out score, time and messages. Keep toy objects and `restSkin` arrays stable between draws: face moods live on them.
## Audio: `PA.Audio`   (shared/audio.js)
`unlock()`, `muted` get/set (persisted), `play(name, power=1)` for thud, clink, grab, slip, delivered, tick, start, over;
`motor(kind, level)` for continuous 'trolley' / 'winch' hum with level 0..1. All synthesized. Every call safe before unlock and in node.
## Game: crane/game.js + crane/index.html
Round of 60 s, starts on first input. crane/settings.js holds the player's settings (table PARAMS, same keys and ranges as Crane Versus) and the panel. Delivered toy: score += value, time += bonus. Best score in localStorage. Keeps the pile topped up. crane/combo.js: score multiplier and its effects, drawn through `view.fx` (back and front hooks in render.js).
Debug hook: `window.__crane = {sim, view, input, restart}`; `?seed=N` and `?mute` url params.

## Ownership
| Files | Owner |
|---|---|
| shared/physics.js, crane/sim.js, tests/sim*.cjs | sim |
| crane/render.js, tests/render* | render |
| crane/game.js, crane/index.html, index.html, tests/game* | game |
| shared/audio.js, tools/*, tests/audio* | tools |
| CONTRACT.md, README.md | lead |

## Hosting: GitHub Pages, static only
- Root `index.html` is the index of games; each game lives in its own folder and opens at `<game>/index.html`.
- Must work the same from `file://` and from a project subpath such as `https://user.github.io/physarcade/`. So: relative urls
  only (never a leading `/`), link to `crane/index.html` in full, file name case must match exactly, no fetch of local files,
  no server, no CDN, no external fonts.
- All games on one github.io account share localStorage: prefix every key with `physarcade.`.
- `.nojekyll` at the root. Adding a game = one new folder + one entry in the index list.

## Analog control and bag recipes (added)
- `input` may also carry `x` and `y`, floats -1..1 (x right, y down = pay out). The wanted trolley / winch speed scales with them.
  When either is non-zero they replace the four booleans; keyboards keep using the booleans. NaN or missing = 0.
- `PA.Stick.create(el, onMove) -> {x, y, release()}` in `shared/stick.js`: a round analog thumb stick for touch. No game uses it at the moment; the d-pad below took its place.
  `el` is a touch area; the ring sits in it at rest and re-centres under the thumb wherever it lands in the area. `onMove(x, y)`.
  Radial clamp, small dead zone, gentle curve for fine control, and a light axis assist so that a mostly-down push does not drift
  the trolley. Survives extra fingers, pointercancel, blur and rotation. Drawn in the pixel style: white 1-bit ring, solid knob.
- `PA.Dpad.create(el, onMove, {fg, rest, off}?)` in `shared/dpad.js`: the d-pad every game uses on touch. Same interface as the stick, but x and y
  are -1, 0 or 1. Fixed in the middle of `el`; the thumb may slide between arms, diagonals are narrow. `PA.Dpad.disc(svg)` draws the round action button.
- On touch: d-pad under the left thumb = trolley and wire. One big round Grab / Drop button under the right thumb.
- `create({seed, tune, toys, shape})`. `toys` = bag count. `shape = {beans, beanSize, beanMass, bagSize}`: `beans` = average number
  of balls per bag (default 4; kinds keep their relative differences and individual bags vary a little, from the seed),
  the others are multipliers (default 1). Without `shape` everything is exactly as before.
- `extra` (0..200, default 0) makes the cabinet that much taller for upright screens: `bounds.floor`, `chuteTop` and `height` grow, the top
  stays, the winch runs faster to match. 0 is exactly the old game. The page picks it from the shape of the stage at the start of a round.
- `PA.CraneSim.template(kind, shape, count) -> {color, r, restSkin, lumps:[{r,m}]}`: what a bag of that kind with `count` balls
  looks like at rest. Pure and cheap, so a network client can rebuild the look of a bag from kind + count + shape.
- **Time up = controls off.** When the round ends, the d-pad, the Grab button and the key hints grey out (#4a4a4a, no press feedback)
  and game input is ignored: keys, taps and pad. A held direction is released; the claw stays as it was, so a carried toy just hangs.
  Only New round / R, Menu / Esc and mute work. They light up again for the next round. `enabled = false` greys out a pad or stick and
  releases it. In versus: greyed whenever the player cannot play (time up, results, countdown, spectating).

## Squirt
- Own look: black and three greys at about 384 x 224, Bayer dither; only the water is tinted, slightly blue. Needs WebGL 1.
- `PA.SquirtSim.create({seed}) -> sim` (squirt/sim.js, no DOM, deterministic, 120 Hz steps). Metres, y UP, z away from the player.
  `step(dt, input)` with the usual directions plus `fire`; `gun {yaw, pitch, pressure, firing, muzzle, dir, pivot, R}`,
  `board {level, state: 'in'|'play'|'fall', soak 0..1, r, c, pivot, R, roll, tilt, turn, flash}` (R = columns right, up, away),
  particles in `x y z vx vy vz life dens where` up to `count`, `ripples [{x, z, t}]`,
  `drainEvents()` -> `{type: 'hit', ring 0 = bull .. 3}` once per parcel of water, `{type: 'down', level}`.
- `PA.SquirtRender.create(canvas) -> {ok, draw(sim, view), resize()}` (squirt/render.js). Rays in the fragment shader; the water surface is
  blended from the particles on the cpu and handed over as a depth + normal texture, second half its mirror image in the floor.
- `PA.Audio.motor` also knows 'spray' and 'patter' (looped noise).
- Debug hook: `window.__squirt = {sim, view, input, restart, update}`; `?seed=N` and `?mute` url params.
