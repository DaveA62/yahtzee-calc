# Yahtzee Eye

Point your phone camera at your five dice and see, live, the best move:
which dice to keep and reroll, or which box to score.

- **Exact advice.** `strategy.bin` holds the expected remaining score for every
  possible game position, solved by backward induction (`tools/solve.mjs`).
  Perfect play averages 254.59 points. Rules: 35 bonus at 63 upper points,
  100 per extra Yahtzee, forced-joker rule. It optimises your own expected
  score; it does not look at opponents' scores.
- **Camera reading.** `detect.js` finds pips (round blobs on an even face)
  and groups them into dice. No ML model; everything runs on the phone and
  no image leaves it.
- **Score card.** Tap "Write it down" to record the suggested box, or tap any
  row to enter or fix a score. The game is saved on the device.

## Using it on an iPhone

It is a static site with no build step. The camera needs an `https://`
address, so host the repository root somewhere (GitHub Pages, Netlify,
Cloudflare Pages), open the address in Safari, allow the camera, then
Share → Add to Home Screen.

Tips: hold the phone straight above the dice, keep all five in view with a
little space between them, and avoid glare. If a die is misread, tap it.

## Development

```
node tests/serve.mjs            # http://127.0.0.1:8080
node tests/engine.test.mjs      # rules + strategy table checks
cd tests && npm install         # three.js, for the rendered-dice tests
PLAYWRIGHT_PATH=$(npm root -g)/playwright node tests/detect.test.mjs 100
PLAYWRIGHT_PATH=$(npm root -g)/playwright node tests/app.test.mjs
node tools/solve.mjs            # regenerate strategy.bin (~20 s)
```

The detector tests use 3D-rendered dice, not photographs.
