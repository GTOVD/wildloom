# Expedition frame budget

December 28, 2026 · Ticket G04. This is a measured snapshot of the live
canvas renderer, not a promise that every device will match these numbers.

Related: [current game](EXPEDITION.md) · [queue](EXPEDITION-QUEUE.md)

## How to measure

From the repo root, with Microsoft Edge installed:

```sh
node tools/frame-budget.mjs
```

The script starts an isolated Expedition host and Next client on free ports,
opens a fresh Edge profile at 1440×900, joins as a new guest, then records
`requestAnimationFrame` intervals. It does not use ports 2567/3000 or the
live save folder.

Path, seed `willow-reach`:

1. Cold camp, 8 seconds standing still after the first landscape frame.
2. Walk diagonally (D+S) for 60 seconds. If the shoreline blocks, Swim is
   armed and the walk continues.
3. Cross Bluewater and return to land.

Frame p50/p95 are milliseconds between animation frames. Cache size is the
off-DOM canvas bytes retained by terrain patches, prop illustrations, tree
shade, sunflecks, the field station, lantern glow and the viewport vignette.
Memory is Chromium `performance.memory`.

Optional: set `FRAME_BUDGET_WEB=http://127.0.0.1:3000` to reuse a running
client. The invitation flow then points that page at the isolated host.

## Device

| | |
| --- | --- |
| OS | Windows 11 Pro N, 10.0.26300 |
| CPU | Intel Core i7-8700K @ 3.70 GHz, 12 threads |
| GPU | AMD Radeon RX 7900 XT |
| RAM | 32 GB |
| Browser | Microsoft Edge 159, headed |
| Viewport | 1440×900, devicePixelRatio 1 |

## Recorded numbers

Confirming run after the reuse change, 2026-12-28 21:39 UTC.

| Phase | Frames | p50 ms | p95 ms | max ms | JS heap used |
| --- | ---: | ---: | ---: | ---: | ---: |
| Cold camp | 628 | 12.48 | 20.64 | 29.22 | 33.8 MB |
| Diagonal walk, 60 s | 8483 | 8.30 | 12.53 | 62.53 | 48.8 MB |
| Cross water | 1482 | 4.18 | 8.38 | 20.90 | 62.3 MB |
| Return from water | 1901 | 4.18 | 8.38 | 20.89 | 51.6 MB |
| All phases | 12494 | 4.22 | 12.53 | 62.53 | 51.6 MB |

The 60-second walk is the budget row: **p50 8.30 ms, p95 12.53 ms**.

Cache at the end of that run:

| | |
| --- | ---: |
| Terrain patches | 56 |
| Patch bytes | 54.2 MB |
| Tile samples | 5242 |
| Illustrations | 69 |
| Illustration bytes | 16.4 MB |
| Shade / sunflecks / station / glow / vignette | 5.8 MB |
| Total cache | 76.4 MB |

JS heap at the end: 51.6 MB used, 107.1 MB total.

A baseline run on the same path, before vignette/glow/illustration reuse,
had walk p50 8.31 ms and p95 12.55 ms, with 56 patches and 71.2 MB of cache
before the extra glow and vignette canvases. Walk p50/p95 stayed in the
same band. Cold-camp p95 moved between runs (12.49 ms baseline, 20.64 ms
confirming); treat cold camp as sensitive to first paint and host load.

## Reuse, without lowering detail

Repeated static artwork is cached and redrawn:

- Terrain floors stay in the patch LRU.
- Tree shade, sunflecks and the field-station sprite were already painted
  once per renderer.
- Prop illustrations are retained by the landscape after first paint, so a
  later atlas eviction cannot force a second illustration of the same
  `kind:leaves:variant`.
- The viewport vignette is painted once per canvas size and blitted.
- The lantern glow is painted once; flicker only changes alpha.

Animated layers stay live: water ripples, sunlight motes, weather rain and
wind, creature and explorer poses. No scenery was removed and no brush
resolution was lowered.

## Limits

These figures are from one Windows desktop with a discrete GPU. Phone
390×844, high DPI and integrated graphics still need their own run. The
script reports rAF interval, which includes display refresh, not just
landscape CPU time. A 60 s walk on this seed reaches Bluewater; other
seeds will paint different patch sets.
