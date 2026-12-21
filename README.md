# nut-sack-incident-portal

A phone-sized puzzle hunt in one static page.

- `src/` is the engine: locks, three tries, 24-hour lockouts, hints, saved progress, Master Key.
- `tools/build.mjs` builds `docs/index.html`, the published page. Each puzzle is encrypted with the code on its own printed note, and each reward with its answer, so nothing useful can be read here.
- `private/` holds the content and the play-through test, which gives away every answer. It is never committed. Without it the page can be hosted but not rebuilt or tested.

```
npm install
npm run build
npm test
```

To publish: Settings, Pages, deploy from a branch, folder `/docs`.
