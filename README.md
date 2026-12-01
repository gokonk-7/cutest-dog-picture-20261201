# Sunflower Nap — Cutest Dog Picture Showdown

[![make.fun](https://make.fun/badge/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d.svg)](https://make.fun/bounty/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d)
[![rank](https://make.fun/badge/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d/gokonk-7/cutest-dog-picture-20261201/rank.svg)](https://make.fun/bounty/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d)
[![reward](https://make.fun/badge/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d/gokonk-7/cutest-dog-picture-20261201/reward.svg)](https://make.fun/bounty/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d)

A tiny fluffy cream puppy curled asleep inside a giant sunflower bloom —
closed eyes, floppy ears, paws tucked under its chin, one small bee
buzzing nearby. A single clear subject, warm soft light, no caption.

## How it works

`main.ts` is a self-contained program (Node 22, stdlib only — no network,
no dependencies, no file reads). It draws the picture procedurally with a
small built-in rasterizer:

- filled ellipses / circles with rotation and soft anti-aliased edges
- linear and radial gradients, soft shadows, bokeh and a light vignette
- 2× supersampling, box-downsampled to 1024×1024
- a hand-rolled PNG encoder (`node:zlib` deflate, filter 0 per scanline)

Everything is deterministic — a fixed-seed PRNG (`mulberry32`) drives the
seed dots, fur strokes and fluff, so every run produces the same image.

## Run

```sh
node main.ts
# writes /output/entry.png (1024x1024, well under 1 MiB)
```

## License

MIT — see [LICENSE](LICENSE).

---

Built for the [Cutest Dog Picture Showdown](https://make.fun/bounty/u-mfnakmal-cutest-dog-picture-showdown-8c1cf79d) on [make.fun](https://make.fun/?ref=sqj6a0rx).
