# Browser matrix (G06)

G05 remains the two-context Chromium path: roll, confirm, reload, wild fight,
swim, and a friendly duel. G06 repeats that path on Firefox and WebKit, then
adds high DPI, phone portrait/landscape, pointer-capture loss, and offline
resume.

The harness still boots an isolated guest host and Next on ephemeral ports.
It never uses `:2567`, `:3000`, or live Expedition saves. Failure screenshots
and traces land in gitignored `test-results/`. Do not commit `.next-e2e`,
Playwright reports, or generated builds.

## Install and run

From the repo root, with Node on `PATH`:

```sh
pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
```

Without a pnpm shim:

```sh
node ./node_modules/@playwright/test/cli.js install chromium firefox webkit
node ./node_modules/@playwright/test/cli.js test -c playwright.config.mts
```

One project:

```sh
node ./node_modules/@playwright/test/cli.js test -c playwright.config.mts --project=firefox
node ./node_modules/@playwright/test/cli.js test -c playwright.config.mts --project=webkit --grep "G05"
node ./node_modules/@playwright/test/cli.js test -c playwright.config.mts --project=phone-portrait
```

If a Playwright browser binary is missing, that project stays in
`playwright.config.mts` and matches no tests. Install the browser, then rerun.
This Windows session installed Chromium 131, Firefox 132, and WebKit 18.2.

## Projects

| Project | Viewport | Cases |
| --- | --- | --- |
| `chromium` | 1280×800 | G05, pointer capture loss, offline resume, desktop smoke |
| `firefox` | 1280×800 | G05, offline resume, desktop smoke |
| `webkit` | 1280×800 | G05, offline resume, desktop smoke |
| `chromium-hidpi` | 1280×800 @2x | sharp world canvas, HUD, pointer capture loss |
| `phone-portrait` | 390×844, touch | starter/journal/controls, capture loss, offline resume |
| `phone-landscape` | 844×390, touch | starter/journal/controls, capture loss |

`g02-readability` is a separate G02 project on the same harness.

## Reproduction notes

**High DPI.** `deviceScaleFactor: 2`. The world canvas backing store must be
`round(cssSize * min(2, devicePixelRatio))`. Journal and Swim stay reachable.

**Phone.** Portrait 390×844 and landscape 844×390 with touch. After confirm,
Journal opens and closes, Swim stays visible, and the page does not scroll
sideways.

**Pointer capture loss.** Hold a pointer on the world canvas until walk
intents fire, then cancel capture (`pointercancel` / `releasePointerCapture` /
`lostpointercapture`). Walk intents with a non-zero direction must stop.
Keyboard movement still works afterwards.

**Offline resume.** The connection layer parks a guest for 20s
(`RESUME_GRACE_MS`) and retries every 400 ms. The test sets the context
offline, closes the tracked Expedition socket, restores the network, and
checks the same trainer, Journal, and walking. Chromium may log a failed
`/api/auth/session` fetch while offline; Firefox may log a failed
`ws://…/expedition` retry. Those disconnect messages are ignored only in
this case.

**WebKit G05.** Playwright WebKit on Windows is slower and pickier about
accessible names. The G05 helpers search Meet/Duel/Swim with button text,
release stuck walk keys, return to land after the swim assertion, steer both
guests back into duel range, and force-click **Back to the wilds**. A full
WebKit G05 pass took about 6 minutes here.

**Hydration.** Valley SSR can warn `Prop %s did not match` on Chromium and
`Prop transform did not match` on Firefox. Those known warnings stay ignored.

## 2026-12-28 run

Isolated host/web ports, live `:2567` and `:3000` left running.

Passed: Chromium, Firefox, and WebKit G05; G06 high DPI; phone portrait and
landscape; pointer capture loss; offline resume on Chromium, Firefox, WebKit,
and phone portrait.

The same `pnpm test:e2e` invocation also ran G02. That case failed on a
protocol syntax error in `packages/protocol/src/expedition.ts` and a missing
journal `.status-mark` legend. That failure is outside G06.
